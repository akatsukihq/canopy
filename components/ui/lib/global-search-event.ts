export const OPEN_GLOBAL_SEARCH_EVENT = "canopy:open-global-search";

export type OpenGlobalSearchDetail = {
  family?: "paperwork" | "devtools" | "media" | "pdf" | "design" | "downloaders";
  initialQuery?: string;
  publicSiteUrl?: string;
  trigger?: HTMLElement;
};

export function dispatchOpenGlobalSearch(detail: OpenGlobalSearchDetail = {}) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<OpenGlobalSearchDetail>(OPEN_GLOBAL_SEARCH_EVENT, { detail }));
}
