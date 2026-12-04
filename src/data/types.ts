import type { IconName } from "../components/ui/icons";

/** A tool hosted elsewhere, shown as a module card on the Discord page. */
export interface ToolLink {
  name: string;
  description: string;
  href?: string;
  /** The heading it sits under. */
  section: string;
  /** Its colour on hover, from Cryptic's palette. */
  color: string;
  icon: IconName;
  /** A file served from this site rather than a link to another one. */
  download?: boolean;
  /** The file to download straight from the card, when `href` is its page. */
  file?: string;
  /** Opens the snippet dialog instead of a link. */
  modal?: string;
}
