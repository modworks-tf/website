/** The Tools tab: things that run on the site itself. */

import type { IconName } from "../components/ui/icons";

export interface SiteTool {
  name: string;
  description: string;
  href: string;
  color: string;
  icon: IconName;
}

export const CROSSHAIR_MAKER: SiteTool = {
  name: "Crosshair Maker",
  description: "Draw your own TF2 crosshair and download it ready for tf/custom.",
  href: "/app/tools/crosshair-maker",
  color: "#fb7185",
  icon: "crosshair",
};

export const VIEWMODEL_EDITOR: SiteTool = {
  name: "Viewmodel Editor",
  description: "Move and turn your viewmodels per weapon, previewed as the game draws them, and download them for tf/custom.",
  href: "/app/tools/viewmodel-editor",
  color: "#a78bfa",
  icon: "viewmodel",
};

export const SCOPE_REMOVER: SiteTool = {
  name: "Scope Remover",
  description: "Finds the HUD you play with and makes the file that hides its sniper scope, casual servers included.",
  href: "/app/tools/scope-remover",
  color: "#34d399",
  icon: "scope",
};

export const NO_HANDS: SiteTool = {
  name: "No Hands",
  description: "Hide your viewmodel's hands, and keep them on just the weapons you pick, previewed as the game draws them.",
  href: "/app/tools/no-hands",
  color: "#fbbf24",
  icon: "hand",
};

export const HITSOUND_CONVERTER: SiteTool = {
  name: "Hitsound Converter",
  description: "Turn almost any sound into a TF2 hit or kill sound: cut it, level it, hear it, and download the WAV the game plays.",
  href: "/app/tools/hitsound-converter",
  color: "#38bdf8",
  icon: "music",
};

export const tools: SiteTool[] = [CROSSHAIR_MAKER, VIEWMODEL_EDITOR, NO_HANDS, SCOPE_REMOVER, HITSOUND_CONVERTER];
