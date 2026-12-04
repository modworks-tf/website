/** The Discord side: client mods and themes, and a system-wide equalizer. */

import type { ToolLink } from "./types";

export const tools: ToolLink[] = [
  {
    name: "Vencord",
    description: "A Discord client mod that blocks tracking, adds plugins, theme support and more.",
    href: "https://vencord.dev/",
    section: "Client mods",
    color: "#f472b6",
    icon: "plug",
  },
  {
    name: "BetterDiscord",
    description: "Extends what Discord can do with new features.",
    href: "https://betterdiscord.app/",
    section: "Client mods",
    color: "#60a5fa",
    icon: "wand",
  },
  {
    name: "OpenAsar",
    description: "A rewrite of part of Discord's desktop code, faster and with more features.",
    href: "https://openasar.dev/",
    section: "Client mods",
    color: "#fbbf24",
    icon: "bolt",
  },
  {
    name: "Custom CSS",
    description: "CSS snippets that restyle the Discord client. Use them with Vencord, OpenAsar or BetterDiscord.",
    section: "Themes and audio",
    color: "#38bdf8",
    icon: "code",
    modal: "customcss-modal",
  },
  {
    name: "Noise Filter",
    description: "RNNoise for your microphone: a VST plugin that filters out background noise in Equalizer APO.",
    href: "/app/discord/noise-filter",
    file: "/downloads/librnnoise_vst.dll",
    section: "Themes and audio",
    color: "#2dd4bf",
    icon: "mic",
  },
  {
    name: "Equalizer APO",
    description: "A parametric and graphic equalizer for Windows.",
    href: "https://sourceforge.net/projects/equalizerapo/",
    section: "Themes and audio",
    color: "#4ade80",
    icon: "volume",
  },
];
