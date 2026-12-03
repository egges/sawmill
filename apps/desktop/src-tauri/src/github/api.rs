//! GitHub's REST API: the App's installations and the workspaces'
//! repositories.

use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::json;

use super::account::{GitHubUser, access_token, user};
use super::{WORKSPACE_TOPIC, install_url};
use crate::devlog;

const API: &str = "https://api.github.com";

pub(super) fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(20)))
        .http_status_as_error(false)
        .user_agent("Sawmill-Desktop")
        .build()
        .into()
}

/// A failed API call: the HTTP status (0 when GitHub couldn't be reached)
/// and GitHub's message.
#[derive(Debug)]
pub struct ApiError {
    pub status: u16,
    pub message: String,
}

impl std::fmt::Display for ApiError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        if self.status == 0 {
            write!(f, "Couldn't reach GitHub: {}", self.message)
        } else {
            write!(f, "GitHub said: {} ({})", self.message, self.status)
        }
    }
}

fn api<T: serde::de::DeserializeOwned>(
    method: &str,
    path: &str,
    token: &str,
    body: Option<serde_json::Value>,
) -> Result<T, ApiError> {
    api_with(method, path, token, body, "application/vnd.github+json")
}

fn api_with<T: serde::de::DeserializeOwned>(
    method: &str,
    path: &str,
    token: &str,
    body: Option<serde_json::Value>,
    accept: &str,
) -> Result<T, ApiError> {
    let unreachable = |e: ureq::Error| ApiError {
        status: 0,
        message: e.to_string(),
    };
    let url = format!("{API}{path}");
    let agent = agent();
    let auth = format!("Bearer {token}");
    let body = body.unwrap_or(json!({}));
    let mut response = match method {
        "GET" => agent
            .get(&url)
            .header("Authorization", &auth)
            .header("Accept", accept)
            .header("X-GitHub-Api-Version", "2022-11-28")
            .call(),
        "DELETE" => agent
            .delete(&url)
            .header("Authorization", &auth)
            .header("Accept", accept)
            .header("X-GitHub-Api-Version", "2022-11-28")
            .call(),
        "PUT" => agent
            .put(&url)
            .header("Authorization", &auth)
            .header("Accept", accept)
            .header("X-GitHub-Api-Version", "2022-11-28")
            .send_json(body),
        _ => agent
            .post(&url)
            .header("Authorization", &auth)
            .header("Accept", accept)
            .header("X-GitHub-Api-Version", "2022-11-28")
            .send_json(body),
    }
    .map_err(unreachable)?;
    let status = response.status().as_u16();
    let text = response.body_mut().read_to_string().map_err(unreachable)?;
    if !(200..300).contains(&status) {
        let message = serde_json::from_str::<serde_json::Value>(&text)
            .ok()
            .and_then(|v| api_message(&v))
            .unwrap_or(text);
        return Err(ApiError { status, message });
    }
    // 204 No Content, e.g. after deleting.
    let text = if text.trim().is_empty() {
        "null".to_string()
    } else {
        text
    };
    serde_json::from_str(&text).map_err(|e| ApiError {
        status,
        message: format!("unexpected answer: {e}"),
    })
}

/// GitHub's error message, with the details of a validation error.
fn api_message(body: &serde_json::Value) -> Option<String> {
    let message = body.get("message")?.as_str()?.to_string();
    let details: Vec<&str> = body
        .get("errors")
        .and_then(|e| e.as_array())
        .into_iter()
        .flatten()
        .filter_map(|e| e.get("message").and_then(|m| m.as_str()))
        .collect();
    Some(if details.is_empty() {
        message
    } else {
        format!("{message}: {}", details.join("; "))
    })
}

pub(super) fn fetch_user(token: &str) -> Result<GitHubUser, String> {
    api("GET", "/user", token, None).map_err(|e| e.to_string())
}

fn signed_in_token() -> Result<String, String> {
    access_token().ok_or_else(|| "Sign in with GitHub first.".to_string())
}

/// Where the App is installed, as far as the signed-in user can see.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Access {
    /// Installed on the user's own account.
    pub installed: bool,
    /// It can reach all of the account's repositories, not just chosen ones.
    pub all_repositories: bool,
    /// Where to install it or change its repositories.
    pub manage_url: String,
    /// The organizations it's installed on, where new spaces can go too.
    pub organizations: Vec<Organization>,
    /// Where to install it on another account: GitHub lets the user pick
    /// one of the organizations they own.
    pub install_url: String,
}

/// An organization the App is installed on.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Organization {
    pub login: String,
    pub avatar_url: String,
    pub all_repositories: bool,
    /// Where an owner changes which of its repositories the App reaches.
    pub manage_url: String,
}

impl Access {
    /// Where to choose the repositories the App reaches for new
    /// repositories on `owner` (an organization, or the user's own account).
    pub fn manage_url_for(&self, owner: Option<&str>) -> String {
        owner
            .and_then(|o| {
                self.organizations
                    .iter()
                    .find(|org| org.login.eq_ignore_ascii_case(o))
            })
            .map_or_else(|| self.manage_url.clone(), |org| org.manage_url.clone())
    }
}

#[derive(Deserialize)]
struct Installations {
    installations: Vec<Installation>,
}

#[derive(Deserialize)]
struct Installation {
    id: u64,
    account: InstallationAccount,
    repository_selection: String,
}

#[derive(Deserialize)]
struct InstallationAccount {
    id: u64,
    login: String,
    avatar_url: String,
    /// "User" or "Organization".
    #[serde(rename = "type")]
    kind: String,
}

impl Installation {
    fn manage_url(&self) -> String {
        if self.account.kind == "Organization" {
            format!(
                "https://github.com/organizations/{}/settings/installations/{}",
                self.account.login, self.id
            )
        } else {
            format!("https://github.com/settings/installations/{}", self.id)
        }
    }
}

fn installations(token: &str) -> Result<Vec<Installation>, String> {
    api::<Installations>("GET", "/user/installations?per_page=100", token, None)
        .map(|found| found.installations)
        .map_err(|e| e.to_string())
}

/// Whether the App is installed anywhere the user can use it: their own
/// account, or an organization they're in (to join its spaces, a member
/// needs nothing on their own account).
pub(super) fn installed_anywhere(token: &str) -> Result<bool, String> {
    Ok(!installations(token)?.is_empty())
}

pub fn access() -> Result<Access, String> {
    let token = signed_in_token()?;
    let user = user().ok_or("Sign in with GitHub first.")?;
    let found = installations(&token)?;
    let own = found.iter().find(|i| i.account.id == user.id);
    let mut organizations: Vec<Organization> = found
        .iter()
        .filter(|i| i.account.kind == "Organization")
        .map(|i| Organization {
            login: i.account.login.clone(),
            avatar_url: i.account.avatar_url.clone(),
            all_repositories: i.repository_selection == "all",
            manage_url: i.manage_url(),
        })
        .collect();
    organizations.sort_by_key(|o| o.login.to_lowercase());
    Ok(Access {
        installed: own.is_some(),
        all_repositories: own.is_some_and(|i| i.repository_selection == "all"),
        manage_url: own.map_or_else(install_url, Installation::manage_url),
        organizations,
        install_url: install_url(),
    })
}

#[derive(Debug, Clone, Deserialize)]
pub struct Repo {
    pub full_name: String,
    pub clone_url: String,
}

/// A repository name GitHub accepts, from a workspace name.
pub fn repo_name(workspace: &str) -> String {
    let mut out = String::new();
    for c in workspace.trim().chars() {
        if c.is_ascii_alphanumeric() || c == '.' || c == '_' {
            out.push(c);
        } else if !out.ends_with('-') {
            out.push('-');
        }
    }
    let out = out.trim_matches(|c| c == '-' || c == '.').to_string();
    if out.is_empty() { "notes".into() } else { out }
}

/// Whether `owner` can be a GitHub account name, so it's safe in a URL.
fn is_login(owner: &str) -> bool {
    !owner.is_empty() && owner.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

/// Create a private repository called `repo` (made safe for GitHub by
/// `repo_name`) for a workspace on the user's account, or in the
/// organization `owner`, picking "Name-2" and so on if the name is taken.
pub fn create_private_repo(workspace: &str, repo: &str, owner: Option<&str>) -> Result<Repo, String> {
    let path = match owner {
        None => "/user/repos".to_string(),
        Some(o) if is_login(o) => format!("/orgs/{o}/repos"),
        Some(o) => return Err(format!("“{o}” isn't a GitHub organization.")),
    };
    let token = signed_in_token()?;
    let base = repo_name(repo);
    for n in 1..=20 {
        let name = if n == 1 {
            base.clone()
        } else {
            format!("{base}-{n}")
        };
        let body = json!({
            "name": name,
            "private": true,
            "description": format!("{} — a Sawmill workspace", workspace.trim()),
            "has_issues": false,
            "has_projects": false,
            "has_wiki": false,
        });
        match api::<Repo>("POST", &path, &token, Some(body)) {
            Ok(repo) => {
                devlog::info("github", format!("Created the private repo {}", repo.full_name));
                // Only for finding it again from other devices; the
                // workspace.json check finds it without the topic too.
                let topics = json!({ "names": [WORKSPACE_TOPIC] });
                if let Err(e) = api::<serde_json::Value>(
                    "PUT",
                    &format!("/repos/{}/topics", repo.full_name),
                    &token,
                    Some(topics),
                ) {
                    devlog::info("github", format!("Couldn't tag {}: {e}", repo.full_name));
                }
                return Ok(repo);
            }
            Err(e) if e.status == 422 && e.message.contains("already exists") => continue,
            Err(e) if e.status == 403 || e.status == 404 => {
                return Err(match owner {
                    None => format!(
                        "Sawmill isn't allowed to create repositories on your account yet. Install it \
                         on your account at {} and try again. ({e})",
                        install_url()
                    ),
                    Some(o) => format!(
                        "Sawmill isn't allowed to create repositories in {o}. An owner of {o} can \
                         install it there at {}, and {o} has to let you create repositories. ({e})",
                        install_url()
                    ),
                });
            }
            Err(e) => return Err(e.to_string()),
        }
    }
    let who = owner.map_or_else(|| "You already have".to_string(), |o| format!("{o} already has"));
    Err(format!(
        "{who} repositories called {base}, {base}-2 and so on up to 20."
    ))
}

/// "owner/repo" for a github.com remote URL (HTTPS or SSH).
pub fn repo_from_url(url: &str) -> Option<String> {
    let url = url.trim();
    let rest = url
        .strip_prefix("https://github.com/")
        .or_else(|| url.strip_prefix("http://github.com/"))
        .or_else(|| url.strip_prefix("git@github.com:"))
        .or_else(|| url.strip_prefix("ssh://git@github.com/"))?;
    let rest = rest.trim_end_matches('/');
    let rest = rest.strip_suffix(".git").unwrap_or(rest);
    let (owner, repo) = rest.split_once('/')?;
    let valid = |part: &str| !part.is_empty() && !part.contains('/');
    (valid(owner) && valid(repo)).then(|| format!("{owner}/{repo}"))
}

/// Delete a repository on GitHub. GitHub keeps it restorable from the
/// owner's settings for 90 days. Only one on the user's own account.
pub fn delete_repo(full_name: &str) -> Result<(), String> {
    let token = signed_in_token()?;
    let me = user().ok_or("Sign in with GitHub first.")?;
    if !owned_by(full_name, &me.login) {
        return Err(format!(
            "{full_name} isn't on your own account: Sawmill only deletes repositories of yours, never a team's."
        ));
    }
    match api::<serde_json::Value>("DELETE", &format!("/repos/{full_name}"), &token, None) {
        Ok(_) => {
            devlog::info("github", format!("Deleted the repo {full_name}"));
            Ok(())
        }
        Err(e) if e.status == 403 => Err(format!(
            "GitHub didn't let Sawmill delete {full_name}. Only its owner or an admin can delete it. ({e})"
        )),
        Err(e) if e.status == 404 => Err(format!(
            "{full_name} wasn't found on GitHub, or Sawmill can't reach it."
        )),
        Err(e) => Err(e.to_string()),
    }
}

/// Whether `full_name` ("ada/notes") is on the account `login`.
pub fn owned_by(full_name: &str, login: &str) -> bool {
    full_name
        .split_once('/')
        .is_some_and(|(owner, _)| owner.eq_ignore_ascii_case(login))
}

/// Whether the App can reach `full_name` (e.g. "ada/notes") with the
/// user's sign-in. A repository the user owns but didn't give the App
/// answers 404, the same as one that doesn't exist.
pub fn can_reach(full_name: &str) -> Result<bool, String> {
    let token = signed_in_token()?;
    match api::<serde_json::Value>("GET", &format!("/repos/{full_name}"), &token, None) {
        Ok(_) => Ok(true),
        Err(e) if e.status == 404 || e.status == 403 => Ok(false),
        Err(e) => Err(e.to_string()),
    }
}

/// A workspace on GitHub this device could join.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteWorkspace {
    /// "ada/My-Notes".
    pub full_name: String,
    /// From its workspace.json.
    pub name: String,
    pub clone_url: String,
}

#[derive(Deserialize)]
struct InstallationRepos {
    repositories: Vec<ListedRepo>,
}

#[derive(Deserialize)]
struct ListedRepo {
    full_name: String,
    clone_url: String,
    #[serde(default)]
    topics: Vec<String>,
    /// "2026-12-03T10:00:00Z", so later is greater as text too.
    #[serde(default)]
    pushed_at: Option<String>,
}

/// Look in at most this many untagged repositories of each account for a
/// workspace.json; tagged ones are always looked at.
const MAX_UNTAGGED_CHECKS: usize = 40;

/// List at most this many pages of 100 repositories of each account: a
/// company's organization can have hundreds.
const MAX_PAGES: usize = 10;

/// The repositories an installation lets the App reach.
fn installation_repos(token: &str, installation: u64) -> Result<Vec<ListedRepo>, String> {
    let mut repos = Vec::new();
    for page in 1..=MAX_PAGES {
        let listed: InstallationRepos = api(
            "GET",
            &format!("/user/installations/{installation}/repositories?per_page=100&page={page}"),
            token,
            None,
        )
        .map_err(|e| e.to_string())?;
        let last = listed.repositories.len() < 100;
        repos.extend(listed.repositories);
        if last {
            break;
        }
    }
    Ok(repos)
}

/// Which of an account's repositories to look in for a workspace: the
/// tagged ones, then the untagged ones pushed to most recently.
fn candidates(repos: Vec<ListedRepo>) -> Vec<ListedRepo> {
    let (mut tagged, mut untagged): (Vec<_>, Vec<_>) = repos
        .into_iter()
        .partition(|r| r.topics.iter().any(|t| t == WORKSPACE_TOPIC));
    untagged.sort_by(|a, b| b.pushed_at.cmp(&a.pushed_at));
    tagged.extend(untagged.into_iter().take(MAX_UNTAGGED_CHECKS));
    tagged
}

/// The workspaces in the repositories the App can reach, for joining them
/// on this device. A repository holds one when it has a workspace.json.
pub fn workspaces() -> Result<Vec<RemoteWorkspace>, String> {
    let token = signed_in_token()?;
    let mut to_check = Vec::new();
    for installation in installations(&token)? {
        // One organization refusing (single sign-on, say) shouldn't hide
        // the others' workspaces.
        match installation_repos(&token, installation.id) {
            Ok(repos) => to_check.extend(candidates(repos)),
            Err(e) => devlog::info(
                "github",
                format!("Couldn't list {}'s repositories: {e}", installation.account.login),
            ),
        }
    }
    let mut found: Vec<RemoteWorkspace> = std::thread::scope(|scope| {
        let checks: Vec<_> = to_check
            .iter()
            .map(|repo| {
                let token = &token;
                scope.spawn(move || workspace_name(token, &repo.full_name).map(|name| (repo, name)))
            })
            .collect();
        checks
            .into_iter()
            .filter_map(|c| c.join().ok().flatten())
            .map(|(repo, name)| RemoteWorkspace {
                full_name: repo.full_name.clone(),
                name,
                clone_url: repo.clone_url.clone(),
            })
            .collect()
    });
    found.sort_by_key(|w| w.name.to_lowercase());
    Ok(found)
}

/// The workspace's name if `full_name` holds a workspace.
fn workspace_name(token: &str, full_name: &str) -> Option<String> {
    let path = format!("/repos/{full_name}/contents/{}", docsync::layout::WORKSPACE_FILE);
    let json: serde_json::Value =
        api_with("GET", &path, token, None, "application/vnd.github.raw+json").ok()?;
    let name = json
        .get("name")
        .and_then(|n| n.as_str())
        .map(str::trim)
        .unwrap_or("");
    Some(if name.is_empty() {
        full_name.rsplit('/').next().unwrap_or(full_name).to_string()
    } else {
        name.to_string()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tells_whose_a_repo_is() {
        assert!(owned_by("Ada/notes", "ada"));
        assert!(!owned_by("acme/notes", "ada"));
        assert!(!owned_by("adam/notes", "ada"));
        assert!(!owned_by("notes", "ada"));
    }

    #[test]
    fn looks_in_tagged_repos_and_the_latest_untagged_ones() {
        let repo = |name: &str, tagged: bool, pushed: Option<&str>| ListedRepo {
            full_name: format!("acme/{name}"),
            clone_url: String::new(),
            topics: if tagged {
                vec![WORKSPACE_TOPIC.into()]
            } else {
                vec![]
            },
            pushed_at: pushed.map(Into::into),
        };
        let mut repos = vec![
            repo("never", false, None),
            repo("space", true, Some("2020-01-01T00:00:00Z")),
        ];
        for n in 0..50 {
            repos.push(repo(
                &format!("r{n:02}"),
                false,
                Some(&format!("2026-11-01T00:00:{n:02}Z")),
            ));
        }
        let picked: Vec<String> = candidates(repos).into_iter().map(|r| r.full_name).collect();
        assert_eq!(picked.len(), 1 + MAX_UNTAGGED_CHECKS);
        assert_eq!(picked[0], "acme/space");
        assert_eq!(picked[1], "acme/r49");
        assert_eq!(picked[MAX_UNTAGGED_CHECKS], "acme/r10");
        assert!(!picked.contains(&"acme/never".to_string()));
    }

    #[test]
    fn finds_repos_in_remote_urls() {
        for url in [
            "https://github.com/ada/My-Notes.git",
            "https://github.com/ada/My-Notes",
            "git@github.com:ada/My-Notes.git",
            "ssh://git@github.com/ada/My-Notes.git",
        ] {
            assert_eq!(repo_from_url(url).as_deref(), Some("ada/My-Notes"), "{url}");
        }
        assert_eq!(repo_from_url("https://gitlab.com/ada/notes.git"), None);
        assert_eq!(repo_from_url("/Volumes/USB/notes.git"), None);
        assert_eq!(repo_from_url("https://github.com/ada"), None);
        assert_eq!(repo_from_url("https://github.com/ada/notes/tree/main"), None);
    }

    #[test]
    fn names_repositories_after_workspaces() {
        assert_eq!(repo_name("My Notes"), "My-Notes");
        assert_eq!(repo_name("  Team notes / 2026 "), "Team-notes-2026");
        assert_eq!(repo_name("Ünïcode café"), "n-code-caf");
        assert_eq!(repo_name("???"), "notes");
        assert_eq!(repo_name("v1.2_final"), "v1.2_final");
    }

    #[test]
    fn only_takes_account_names_as_owners() {
        assert!(is_login("acme-inc"));
        assert!(!is_login(""));
        assert!(!is_login("acme/../user"));
        assert!(!is_login("acme?x=1"));
        let refused = create_private_repo("Notes", "Notes", Some("../user")).unwrap_err();
        assert!(refused.contains("isn't a GitHub organization"), "{refused}");
    }

    #[test]
    fn reads_validation_errors() {
        let body = json!({"message": "Repository creation failed.",
            "errors": [{"resource": "Repository", "code": "custom", "field": "name",
                        "message": "name already exists on this account"}]});
        assert_eq!(
            api_message(&body).unwrap(),
            "Repository creation failed.: name already exists on this account"
        );
    }
}
