// Which space a part of the window shows: the page area, the chat and the
// developer panel work on the space of the open page.
import { createContext, useContext } from "react";
import { type SpaceApi, spaceApi } from "./api.ts";

/** The folder of the space below it (`WorkspaceInfo.path`). */
export const SpaceContext = createContext<string | null>(null);

/** The API of the space this part of the window shows. */
export function useSpace(): SpaceApi {
  const workspace = useContext(SpaceContext);
  if (!workspace) throw new Error("Not inside a space");
  return spaceApi(workspace);
}
