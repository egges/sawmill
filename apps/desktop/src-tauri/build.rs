fn main() {
    // The GitHub App's client secret, for signing in through the browser
    // (see `github::client_secret`). It comes from the environment or from
    // the gitignored file `github-client-secret`, never from git. Without
    // it the app falls back to signing in with a code (the device flow).
    println!("cargo:rerun-if-changed=github-client-secret");
    println!("cargo:rerun-if-env-changed=SAWMILL_GITHUB_CLIENT_SECRET");
    let secret = std::env::var("SAWMILL_GITHUB_CLIENT_SECRET")
        .ok()
        .or_else(|| std::fs::read_to_string("github-client-secret").ok())
        .map(|s| s.trim().to_string())
        .unwrap_or_default();
    println!("cargo:rustc-env=SAWMILL_GITHUB_CLIENT_SECRET={secret}");
    git_version();
    tauri_build::build()
}

/// What git says this build is (`0.2.4-25-gff7ea11`: 25 commits after the
/// tag v0.2.4), for development builds, whose own version in tauri.conf.json
/// never changes (see `run` in lib.rs). Empty outside a git checkout.
fn git_version() {
    let git = |args: &[&str]| {
        std::process::Command::new("git")
            .args(args)
            .output()
            .ok()
            .filter(|out| out.status.success())
            .map(|out| String::from_utf8_lossy(&out.stdout).trim().to_string())
    };
    // Again after a commit, a checkout or a new tag. A worktree has its own
    // HEAD but shares the tags.
    if let Some(dir) = git(&["rev-parse", "--path-format=absolute", "--git-dir"]) {
        let common = git(&["rev-parse", "--path-format=absolute", "--git-common-dir"]);
        let paths = [format!("{dir}/HEAD"), format!("{dir}/logs/HEAD")]
            .into_iter()
            .chain(
                common
                    .iter()
                    .flat_map(|c| [format!("{c}/refs/tags"), format!("{c}/packed-refs")]),
            );
        for path in paths.filter(|p| std::path::Path::new(p).exists()) {
            println!("cargo:rerun-if-changed={path}");
        }
    }
    let version = git(&["describe", "--tags", "--match", "v[0-9]*"])
        .map(|v| v.trim_start_matches('v').to_string())
        .unwrap_or_default();
    println!("cargo:rustc-env=SAWMILL_GIT_VERSION={version}");
}
