/** The TF2 side: the mods and tools, how to install them, and the questions people ask. */

import type { IconName } from "../components/ui/icons";

export interface Credit {
  name: string;
  role: string;
  href?: string;
}

/**
 * A picture on a mod's page, from src/assets (see src/lib/shots.ts). A
 * "compare" is two of the same view, one over the other with a slider
 * between; a "pair" is two side by side, for views that don't line up; a
 * "slideshow" steps through several on its own, with arrows and dots to pick one.
 */
export type Shot = { title: string; caption?: string; alt: string } & (
  | { type: "image"; src: string; /** Small and sharp-edged, so it's shown at its own size. */ pixel?: boolean }
  | { type: "compare"; before: string; after: string; labels?: [string, string] }
  | { type: "pair"; left: string; right: string; labels: [string, string] }
  | { type: "slideshow"; slides: { src: string; label: string }[] }
);

export interface Tf2Mod {
  /** Its address in the app: /app/mods/<slug>. */
  slug: string;
  name: string;
  description: string;
  /**
   * "mod": files that go in tf/custom. "tool": a program you run, which makes
   * or installs them. "snippet": console commands to paste into a config.
   * Programs list under their own heading on the Mods page; the rest under
   * Modifications.
   */
  kind: "mod" | "tool" | "snippet";
  /** What part of the game it changes. */
  category: string;
  creator: string;
  version: string;
  /** The download; a snippet has none. */
  href?: string;
  /**
   * Several downloads to pick between, one file each: a dropdown by the
   * Download button picks which it gets, and which preview shows. `href` is
   * the first option's. An option without a `preview` (a picture from
   * src/assets) shows a placeholder. With a `prompt`, the dropdown opens on
   * it instead of a file, the button waits for a pick, and the previews play
   * as a slideshow from the option named `slideshowFrom` (else the first).
   */
  choice?: {
    label: string;
    prompt?: string;
    slideshowFrom?: string;
    options: { name: string; href: string; preview?: string }[];
  };
  /**
   * Its mod page on GameBanana, by number (gamebanana.com/mods/<id>): its
   * downloads, every file the page has ever had, are counted too. Added to
   * a GitHub download's; in place of a GameBanana one's, which they include.
   */
  gamebanana?: number;
  /** What the download is, where its address doesn't say (GameBanana's don't). */
  format?: string;
  /** What a .zip download holds: a .vpk, or a folder (the default). */
  contains?: "vpk" | "folder";
  /** A snippet's commands, to copy into a config. */
  snippet?: string;
  /** Its own colour: the card's outline on hover, and the accents on its page. */
  color: string;
  icon: IconName;
  /** The longer description on its page, a paragraph each. */
  about: string[];
  /** What it changes, a few words each: a list under About. */
  changes?: string[];
  credits: Credit[];
  /** Its own pages: the source, a wiki, a thread. */
  links?: { label: string; href: string }[];
  /** Its own setup steps, in place of the usual ones for its kind. */
  setup?: { description: string; steps: { title: string; text?: string; html?: string }[] };
  /** Where it goes, on its page's details, where it isn't the usual for its kind. */
  goesIn?: string;
  /** How to remove it, where it isn't the usual for its kind. */
  removal?: string;
  /** A second set of steps after the usual ones, for a common setup that needs its own. */
  extraSteps?: { id: string; title: string; description: string; steps: { title: string; text?: string; html?: string }[] };
  /** Questions about this one in particular; the general ones live on Support. */
  faq?: { q: string; a: string }[];
  /** Shown in the banner over the Mods grid, as well as by its card in it. */
  featured?: boolean;
  /** A few words each on what it does, as chips in the banner. */
  highlights?: string[];
  /** Pictures on its page; the first is its card's too, unless `card` is given. */
  shots?: Shot[];
  /** A picture just for its card (or a before and after), from src/assets. */
  card?: string | { before: string; after: string };
  /** "contain" shows all of its card picture, as for a program's window. */
  cardFit?: "contain";
}

/** One of Custom Bullet Tracers' effects, from its release on GitHub. */
const tracer = (effect: string) =>
  `https://github.com/modworks-tf/mods/releases/download/custom-bullet-tracers-1.0/custom_bullet_tracers_${effect}.vpk`;

export const all: Tf2Mod[] = [
  {
    slug: "fastload",
    name: "Fastload",
    kind: "tool",
    category: "Mod manager",
    description: "A mod manager and preloader that gets your mods working on casual servers.",
    creator: "iMicro",
    version: "1.0.2",
    // GitHub sends this address to the newest release's fastload.exe, so the
    // file is always current; only `version` needs bumping for the label.
    href: "https://github.com/modworks-tf/Fastload/releases/latest/download/fastload.exe",
    format: "Windows program",
    color: "#02a9ff",
    icon: "bolt",
    featured: true,
    card: "mods/fastload/mods.png",
    cardFit: "contain",
    highlights: ["Load order", "Profiles", "Casual support", "Particle merging", "Skyboxes on every map", "Competitive mode"],
    shots: [
      {
        type: "slideshow",
        title: "The program",
        caption: "Your mods in order, the particle effects they change, Competitive mode and the settings.",
        alt: "Fastload's window",
        slides: [
          { src: "mods/fastload/mods.png", label: "Mods" },
          { src: "mods/fastload/particles.png", label: "Particles" },
          { src: "mods/fastload/particles-toggle.png", label: "Particles · Effect by effect" },
          { src: "mods/fastload/competitive.png", label: "Competitive" },
          { src: "mods/fastload/settings.png", label: "Settings" },
        ],
      },
    ],
    about: [
      "Fastload is a mod manager for TF2 in one small .exe, with nothing to install. Drop your mods on its window, as .zip, .rar, .7z or .vpk files or folders, put them in order and press Apply. It packs them into one VPK, and where two change the same file, the one higher in the list wins.",
      "Apply also gets them working on Valve's casual servers: it patches gameinfo.txt, preloads materials on the main menu, moves sounds to where casual allows them, and fits particles and skyboxes into TF2's own files. Everything it touches is backed up first, and Settings → Put TF2's files back undoes all of it.",
      "Particle mods are merged into one set, and you choose which mod wins for a whole type of effect or effect by effect. Profiles keep separate mod lists, Competitive mode keeps only the mods leagues allow, and a compatibility checker flags missing textures, broken models and files in the wrong place.",
    ],
    setup: {
      description: "It's one program: it keeps your mods and puts them into the game when you apply.",
      steps: [
        {
          title: "Download and run it",
          text: "It's one .exe with nothing to install, so keep it wherever you like. Windows may say it protected your PC, since the exe isn't signed: click More info, then Run anyway.",
        },
        {
          title: "Let it set up TF2",
          html: "It finds TF2 by itself and checks that your launch options have <code>+exec fastload_preload.cfg</code>. If they don't, Do it for me adds it (Steam restarts to save it).",
        },
        {
          title: "Add your mods and apply",
          text: "Import the mods already in tf/custom, or drop .zip, .rar, .7z and .vpk files or mod folders on the window. Click Apply, then launch TF2 from Steam as usual.",
        },
      ],
    },
    goesIn: "Anywhere you like",
    removal:
      "In its Settings, use Put TF2's files back and Restore originals, and take +exec fastload_preload.cfg out of TF2's launch options. Then delete fastload.exe and the %APPDATA%\\Fastload folder.",
    credits: [
      { name: "iMicro", role: "Creator", href: "https://github.com/WhyiMicro" },
      { name: "cueki", role: "casual-preloader, which the casual support builds on" },
      { name: "Font Awesome", role: "Icons (SIL OFL 1.1)", href: "https://fontawesome.com" },
    ],
    links: [
      { label: "Source on GitHub", href: "https://github.com/modworks-tf/Fastload" },
      { label: "Releases", href: "https://github.com/modworks-tf/Fastload/releases" },
    ],
    faq: [
      {
        q: "Windows says it protected my PC.",
        a: "The exe isn't signed, since certificates cost money. Click More info, then Run anyway. Each release has a fastload.exe.sha256 to check your download against.",
      },
      {
        q: "When do I need to apply again?",
        a: "Whenever you change your mods, and after TF2 updates. Fastload tells you when it's needed.",
      },
      {
        q: "Does it manage my HUD?",
        a: "No, HUDs stay in tf/custom as they are. Mods you import from tf/custom are moved into a backup when you apply, so they don't load twice; Settings → Restore originals puts them back.",
      },
      {
        q: "Can I use it for league matches?",
        a: "Turn on Competitive mode and apply. It keeps only the mods you pick (HUDs, crosshairs and hitsounds to start with) and puts TF2's files back to stock. Check your league's rules first.",
      },
      {
        q: "It crashed.",
        a: "It saves a crash.log in %APPDATA%\\Fastload. Attach it when you report the problem on GitHub or in the Discord.",
      },
    ],
  },
  {
    slug: "lilith",
    name: "lilith",
    kind: "mod",
    category: "Menu",
    description: "A customizable, useful UI in TF2.",
    creator: "iMicro",
    version: "1.4.1",
    href: "https://github.com/WhyiMicro/lilith/releases/download/1.4.1/lilith.vpk",
    color: "#c084fc",
    icon: "menu",
    card: "mods/lilith/menus.png",
    highlights: ["FPS & net_graph", "Viewmodels & FOV", "Crosshairs", "Loadout presets", "HUD fixes", "Server list"],
    shots: [
      {
        type: "image",
        title: "The menus",
        caption: "Every menu, opened with a key and picked with the number keys.",
        alt: "All of lilith's menus side by side",
        src: "mods/lilith/menus.png",
      },
      {
        type: "compare",
        title: "Transparent viewmodels",
        caption: "Your weapon, see-through, so it never hides what's behind it.",
        alt: "A rocket launcher viewmodel, solid and then see-through",
        before: "mods/lilith/transparent-off.webp",
        after: "mods/lilith/transparent-on.webp",
        labels: ["Off", "On"],
      },
      {
        type: "pair",
        title: "Flip viewmodels",
        caption: "Hold your weapon in either hand, switched from the menu.",
        alt: "A shovel held on the left of the screen, and on the right",
        left: "mods/lilith/flip-left.webp",
        right: "mods/lilith/flip-right.webp",
        labels: ["Left", "Right"],
      },
      {
        type: "image",
        title: "On startup",
        caption: "lilith says hello in the console when the game starts.",
        alt: "lilith's logo drawn in text in the TF2 console",
        src: "mods/lilith/startup.webp",
      },
    ],
    about: [
      "lilith is a menu you open in game. It puts the settings you'd otherwise type into the console behind buttons: the FPS and net_graph readouts, viewmodels and their field of view, chat and voice, your loadout presets and your crosshair.",
      "It also carries a few fixes for when the game misbehaves, such as reloading the HUD, textures and materials, or clearing the lighting glitches that can follow an alt-tab, and a list of up to nine servers you can join from the menu.",
    ],
    credits: [
      { name: "iMicro", role: "Creator", href: "https://github.com/WhyiMicro" },
      { name: "RealWinterPyro", role: "Contributor", href: "https://github.com/RealWinterPyro" },
      { name: "ReplayCoding", role: "Contributor", href: "https://github.com/ReplayCoding" },
      { name: "Deer", role: "Fixed the .vpk crash in 1.4.0", href: "https://github.com/DeerUwU" },
      { name: "wget", role: "Flipping viewmodels in game", href: "https://github.com/wgetJane" },
      { name: "jooonior", role: "Transparent viewmodels", href: "https://github.com/jooonior" },
      { name: "hbivnm", role: "Suggestions", href: "https://github.com/hbivnm" },
      { name: "cheddartaco", role: "Auto RP", href: "https://gamebanana.com/members/2003624" },
    ],
    links: [
      { label: "Source on GitHub", href: "https://github.com/WhyiMicro/lilith" },
      { label: "Wiki", href: "https://github.com/WhyiMicro/lilith/wiki" },
      { label: "Releases", href: "https://github.com/WhyiMicro/lilith/releases" },
    ],
    faq: [
      {
        q: "Why did my demo stop recording?",
        a: "Flipping your viewmodels from the menu stops a demo you're recording. Flip them before you start recording.",
      },
      {
        q: "Transparent viewmodels don't work.",
        a: "They need DirectX level 90 or higher (mat_dxlevel 90+).",
      },
      {
        q: "Where do I change the server bookmarks?",
        a: "In lilith_servers.cfg, in the overrides folder inside tf/cfg. The wiki explains the format.",
      },
    ],
  },
  {
    slug: "black-skybox",
    name: "Black Skybox",
    kind: "mod",
    category: "Skybox",
    description: "Replaces every map's sky with flat black.",
    creator: "iMicro",
    version: "1.0",
    href: "https://github.com/modworks-tf/mods/releases/download/black-skybox-1.0/black_skybox.zip",
    gamebanana: 432580,
    contains: "vpk",
    color: "#a1a1aa",
    icon: "sky",
    shots: [
      {
        type: "compare",
        title: "Before and after",
        caption: "The same view of the map with its usual sky, and with Black Skybox.",
        alt: "Buildings on a hill under a blue sky, then under a flat black sky",
        before: "mods/black-skybox/before.webp",
        after: "mods/black-skybox/after.webp",
      },
    ],
    about: [
      "Black Skybox swaps the sky on every map for plain black. Nothing moves or glows behind the map any more, so players, projectiles and buildings stand out against it.",
    ],
    credits: [{ name: "iMicro", role: "Creator", href: "https://github.com/WhyiMicro" }],
    links: [{ label: "Releases on GitHub", href: "https://github.com/modworks-tf/mods/releases" }],
    faq: [
      {
        q: "The sky is back to normal on some servers.",
        a: "Servers that enforce sv_pure only allow the game's own materials, so custom ones don't load there.",
      },
    ],
  },
  {
    slug: "no-first-person-shields",
    name: "No First Person Shields",
    kind: "mod",
    category: "Viewmodels",
    description: "Hides the Demoman's shield in first person, but keeps it on him in third person.",
    creator: "iMicro",
    version: "1.0",
    href: "https://github.com/modworks-tf/mods/releases/download/no-first-person-shields-1.0/no_first_person_shields.vpk",
    gamebanana: 754301,
    color: "#f87171",
    icon: "shield",
    shots: [
      {
        type: "slideshow",
        title: "First and third person",
        caption: "Each shield as you see it, with no shield in your way, and as everyone else sees you, with the shield on your arm.",
        alt: "The Demoman with a shield equipped, in first and third person",
        slides: [
          { src: "mods/no-first-person-shields/1-first.webp", label: "Splendid Screen · First person" },
          { src: "mods/no-first-person-shields/1-third.webp", label: "Splendid Screen · Third person" },
          { src: "mods/no-first-person-shields/2-first.webp", label: "Tide Turner · First person" },
          { src: "mods/no-first-person-shields/2-third.webp", label: "Tide Turner · Third person" },
          { src: "mods/no-first-person-shields/3-first.webp", label: "Chargin' Targe · First person" },
          { src: "mods/no-first-person-shields/3-third.webp", label: "Chargin' Targe · Third person" },
        ],
      },
    ],
    about: [
      "No First Person Shields takes the shield off the Demoman's arm in first person, so it no longer covers the left side of your screen. You still have it, and everyone else still sees it on you.",
      "It changes the Demoman's first-person arms and leaves the shields themselves alone, so it works with every shield.",
    ],
    credits: [{ name: "iMicro", role: "Creator", href: "https://github.com/WhyiMicro" }],
    links: [{ label: "Releases on GitHub", href: "https://github.com/modworks-tf/mods/releases" }],
    faq: [
      {
        q: "The shield is back on some servers.",
        a: "Servers that enforce sv_pure only allow the game's own models, so custom ones don't load there.",
      },
      {
        q: "It stopped working after I installed another mod.",
        a: "It replaces the Demoman's first-person arms, so another mod that changes them (custom animations, for example) clashes with it, and only one of the two loads.",
      },
    ],
  },
  {
    slug: "custom-bullet-tracers",
    name: "Custom Bullet Tracers",
    kind: "mod",
    category: "Particles",
    description: "Turns the tracers of your own shots into one of 14 effects from around the game. Everyone else's stay as they are.",
    creator: "iMicro",
    version: "1.0",
    href: tracer("bignasty"),
    gamebanana: 754286,
    card: "mods/custom-bullet-tracers/card.webp",
    choice: {
      label: "Effect",
      prompt: "Choose effect",
      slideshowFrom: "Merasmus",
      options: [
        { name: "Big Nasty", href: tracer("bignasty"), preview: "mods/custom-bullet-tracers/bignasty.webp" },
        { name: "Distortion", href: tracer("distortion"), preview: "mods/custom-bullet-tracers/distortion.webp" },
        { name: "Gold Arrow", href: tracer("goldarrow"), preview: "mods/custom-bullet-tracers/goldarrow.webp" },
        { name: "Instant", href: tracer("instant"), preview: "mods/custom-bullet-tracers/instant.webp" },
        { name: "Laser Sight", href: tracer("lasersight"), preview: "mods/custom-bullet-tracers/lasersight.webp" },
        { name: "Lightning", href: tracer("lightning"), preview: "mods/custom-bullet-tracers/lightning.webp" },
        { name: "Machina", href: tracer("machina"), preview: "mods/custom-bullet-tracers/machina.webp" },
        { name: "Merasmus", href: tracer("merasmus"), preview: "mods/custom-bullet-tracers/merasmus.webp" },
        { name: "Monoculus", href: tracer("monoculus"), preview: "mods/custom-bullet-tracers/monoculus.webp" },
        { name: "Pomson", href: tracer("pomson"), preview: "mods/custom-bullet-tracers/pomson.webp" },
        { name: "Ray Gun", href: tracer("raygun"), preview: "mods/custom-bullet-tracers/raygun.webp" },
        { name: "Skull Zap", href: tracer("skullzap"), preview: "mods/custom-bullet-tracers/skullzap.webp" },
        { name: "Supernova", href: tracer("supernova"), preview: "mods/custom-bullet-tracers/supernova.webp" },
        { name: "White Line", href: tracer("white"), preview: "mods/custom-bullet-tracers/white-line.webp" },
      ],
    },
    color: "#fbbf24",
    icon: "wand",
    about: [
      "Custom Bullet Tracers swaps the tracers of your own shots for an effect from elsewhere in the game: the Pomson's zap, the Monoculus's beam, a laser sight, Merasmus's magic and more. Pick one in the list by the Download button.",
      "Only your tracers change. Each tracer checks where it starts and which way it points, so a teammate shooting right beside you, aimed somewhere else, keeps the usual look, and so does everyone further away.",
      "Every weapon that fires tracers gets the effect, from the Scattergun to the Minigun.",
    ],
    setup: {
      description: "Each effect is one .vpk: pick it, then put it in tf/custom.",
      steps: [
        {
          title: "Pick an effect and download it",
          text: "Choose one in the list next to the Download button. Each effect is a .vpk of its own.",
        },
        {
          title: "Put it in tf/custom",
          text: "In Steam, right-click Team Fortress 2 → Manage → Browse local files, then open tf/custom. Keep one effect at a time: delete the one you had before.",
        },
        {
          title: "Restart the game",
          text: "TF2 reads custom files when it starts, so close it fully and launch it again.",
        },
      ],
    },
    credits: [
      { name: "iMicro", role: "Creator", href: "https://github.com/WhyiMicro" },
      { name: "Valve", role: "The particle effects it reuses" },
    ],
    links: [{ label: "Releases on GitHub", href: "https://github.com/modworks-tf/mods/releases" }],
    faq: [
      {
        q: "How does it work?",
        a: "TF2 doesn't tell a tracer who fired it: every shot in the game uses the same effect. So the moment a tracer appears, it makes two quick checks, and only turns into your effect if it passes both. Proximity: does it start right in front of you, around your gun? Shots from anyone further away fail. View angle: does it fly the way you're looking, give or take about 40 degrees? A teammate beside you shooting somewhere else fails. Any tracer that fails either check keeps the normal look, which is why everyone else's shots stay as they are.",
      },
      {
        q: "Someone next to me has my effect too.",
        a: "When they shoot from right beside you, the way you're aiming, the game can't tell their shot from yours. Step apart or look elsewhere and theirs look normal again.",
      },
      {
        q: "Can I use two effects at once?",
        a: "No. They all replace the same file, so only one loads. Keep one in tf/custom.",
      },
      {
        q: "My tracers look normal.",
        a: "Another mod that changes tracers or particles (another tracer mod, for example) may be loading first. Remove it, or if you use Fastload, add the effect's .vpk to Fastload like your other mods.",
      },
    ],
  },
  {
    slug: "clean-overlays",
    name: "Clean Overlays",
    kind: "mod",
    category: "Overlays",
    description: "Turns the screen overlays into flat tints: no more blur or warp from Jarate, Über, Bonk! or water.",
    creator: "iMicro",
    version: "1.0",
    href: "https://github.com/modworks-tf/mods/releases/download/clean-overlays-1.0/clean_overlays.vpk",
    color: "#60a5fa",
    icon: "droplet",
    card: "mods/clean-overlays/water-after.webp",
    shots: [
      {
        type: "compare",
        title: "Water",
        caption: "Under the water on 2fort: the murky fog and the warp, then a clear view with a light blue tint.",
        alt: "Underwater on 2fort, foggy and warped, then clear with a light blue tint",
        before: "mods/clean-overlays/water-before.webp",
        after: "mods/clean-overlays/water-after.webp",
      },
      {
        type: "compare",
        title: "Jarate",
        caption: "Covered in Jarate: the same yellow, without the blur and the drips.",
        alt: "A building seen through TF2's Jarate overlay, then through a flat yellow tint",
        before: "mods/clean-overlays/jarate-before.webp",
        after: "mods/clean-overlays/jarate-after.webp",
      },
      {
        type: "compare",
        title: "Gas Passer",
        caption: "Covered in gas: the same green, without the blur.",
        alt: "A view through TF2's Gas Passer overlay, then through a flat green tint",
        before: "mods/clean-overlays/gas-before.webp",
        after: "mods/clean-overlays/gas-after.webp",
      },
      {
        type: "compare",
        title: "Bleeding",
        caption: "Bleeding: a steady light red in place of the pulsing overlay.",
        alt: "A view through TF2's bleed overlay, then through a steady light red tint",
        before: "mods/clean-overlays/bleed-before.webp",
        after: "mods/clean-overlays/bleed-after.webp",
      },
      {
        type: "compare",
        title: "Über (RED)",
        caption: "ÜberCharged on RED: a soft red vignette instead of the warping one.",
        alt: "A room seen through RED's ÜberCharge overlay, then through a soft red vignette",
        before: "mods/clean-overlays/uber-red-before.webp",
        after: "mods/clean-overlays/uber-red-after.webp",
      },
      {
        type: "compare",
        title: "Über (BLU)",
        caption: "ÜberCharged on BLU: a soft blue vignette instead of the warping one.",
        alt: "A room seen through BLU's ÜberCharge overlay, then through a soft blue vignette",
        before: "mods/clean-overlays/uber-blu-before.webp",
        after: "mods/clean-overlays/uber-blu-after.webp",
      },
      {
        type: "compare",
        title: "Bonk!",
        caption: "Drinking Bonk! Atomic Punch: a blue vignette instead of the warp.",
        alt: "A view through the Bonk! Atomic Punch overlay, then through a blue vignette",
        before: "mods/clean-overlays/bonk-before.webp",
        after: "mods/clean-overlays/bonk-after.webp",
      },
      {
        type: "compare",
        title: "On fire",
        caption: "On fire: the flames stay, the orange glow around the edges of the screen goes.",
        alt: "A shed seen while burning, with orange-tinted edges, then with only the flames",
        before: "mods/clean-overlays/fire-before.webp",
        after: "mods/clean-overlays/fire-after.webp",
      },
    ],
    about: [
      "Clean Overlays keeps every screen overlay telling you what's happening to you, but takes out what gets in the way of seeing. Each one is a flat tint drawn straight onto the screen, so nothing behind it is blurred, warped or pixelated any more.",
      "The colours are TF2's own, so Jarate still looks like Jarate and you still know when you're Übered.",
    ],
    changes: [
      "Underwater, on every map: no fog and no warp, just a light blue tint",
      "Jarate: a flat yellow tint",
      "Gas Passer: a flat green tint",
      "Bleeding: a steady light red tint, without the pulse",
      "ÜberCharge: a soft red or blue vignette, without the warp",
      "Bonk! Atomic Punch: a blue vignette, without the warp",
      "On fire: the flames, without the orange glow around the edges",
    ],
    credits: [{ name: "iMicro", role: "Creator", href: "https://github.com/WhyiMicro" }],
    links: [{ label: "Releases on GitHub", href: "https://github.com/modworks-tf/mods/releases" }],
    faq: [
      {
        q: "The overlays are back to normal on some servers.",
        a: "Servers that enforce sv_pure only allow the game's own materials, so custom ones don't load there.",
      },
      {
        q: "One of the overlays still looks like the game's.",
        a: "Another mod that changes the same overlay or water (a HUD or a water mod, for example) may be loading first. Remove it, or if you use Fastload, put Clean Overlays above it in the list.",
      },
    ],
  },
  {
    slug: "no-fog",
    name: "No Fog",
    kind: "mod",
    category: "Fog",
    description: "Takes the fog off most maps, so everything stays clear at any distance.",
    creator: "iMicro",
    version: "1.0",
    href: "https://github.com/modworks-tf/mods/releases/download/no-fog-1.0/no_fog.vpk",
    color: "#a5b4fc",
    icon: "fog",
    card: "mods/no-fog/upward-after.webp",
    shots: [
      {
        type: "compare",
        title: "Upward",
        caption: "Looking out over Upward: the cliffs and buildings in the distance lose the haze and keep their colour.",
        alt: "Upward with hazy cliffs in the distance, then with clear orange cliffs",
        before: "mods/no-fog/upward-before.webp",
        after: "mods/no-fog/upward-after.webp",
      },
      {
        type: "compare",
        title: "Sawmill",
        caption: "Sawmill in the rain: the trees, rocks and waterfall across the map come out of the grey.",
        alt: "Sawmill from above in grey fog, then with the trees and rocks clear",
        before: "mods/no-fog/sawmill-before.webp",
        after: "mods/no-fog/sawmill-after.webp",
      },
      {
        type: "compare",
        title: "Viaduct",
        caption: "Viaduct: the houses across the map lose their purple haze. The mountains behind them stay as they are.",
        alt: "Snowy houses under a bridge on Viaduct with a purple haze, then without it",
        before: "mods/no-fog/viaduct-before.webp",
        after: "mods/no-fog/viaduct-after.webp",
      },
    ],
    about: [
      "No Fog takes the fog off the map, so buildings, players and everything else keep their colour at any distance instead of fading into the haze.",
      "TF2 doesn't let you turn fog off without cheats, so No Fog works through the materials instead: it tells each of the game's own materials to ignore fog. That has a limit. A map can bring its own materials inside it, and those keep their fog, so on maps that do (many community maps among them) some or all of the fog stays.",
    ],
    changes: [
      "The map: buildings, rocks, trees and the ground",
      "Props and pickups",
      "Players, weapons and cosmetics",
      "Projectiles, sprites and particle effects",
    ],
    credits: [{ name: "iMicro", role: "Creator", href: "https://github.com/WhyiMicro" }],
    links: [{ label: "Releases on GitHub", href: "https://github.com/modworks-tf/mods/releases" }],
    faq: [
      {
        q: "Some maps still have fog.",
        a: "No Fog changes TF2's own materials, not the map's fog setting. A map that brings its own materials inside it uses those instead, and they keep their fog. Many community maps do this, so on those some or all of the fog stays, and no mod in tf/custom can reach it.",
      },
      {
        q: "Does it take the fog out of water?",
        a: "No, water is left alone. Clean Overlays clears the fog underwater.",
      },
      {
        q: "The fog is back on some servers.",
        a: "Servers that enforce sv_pure only allow the game's own materials, so custom ones don't load there.",
      },
      {
        q: "Another mod looks wrong with it, or the fog comes back.",
        a: "No Fog replaces thousands of the game's materials, so a mod that changes the same ones (flat textures, for example) clashes with it, and only one of the two loads for each. If you use Fastload, put whichever matters more to you above the other in the list.",
      },
      {
        q: "Something looks off after a TF2 update.",
        a: "No Fog is a copy of the game's materials as they were when it was made. If an update changes them, the update's changes don't show until a new version of No Fog is out.",
      },
    ],
  },
  {
    slug: "venom-crosshairs",
    name: "Venom Crosshairs",
    kind: "tool",
    category: "Crosshairs",
    description: "A tool to create highly customizable, weapon-specific crosshairs.",
    creator: "hbivnm",
    version: "beta 18.0",
    href: "https://github.com/hbivnm/Venom-Crosshairs/releases/download/beta18/VenomCrosshairs_b18.0.zip",
    color: "#4ade80",
    icon: "crosshair",
    card: "mods/venom-crosshairs/app.png",
    cardFit: "contain",
    shots: [
      {
        type: "image",
        title: "The program",
        caption: "Pick a class, a weapon and a crosshair, and every pairing you add lists at the bottom.",
        alt: "The Venom Crosshairs window with a list of crosshairs set per weapon",
        src: "mods/venom-crosshairs/app.png",
      },
    ],
    about: [
      "Venom Crosshairs gives every weapon its own crosshair. You set them up in a window, and it writes the config into tf/custom for you. It can change the explosion effect too.",
    ],
    credits: [
      { name: "hbivnm", role: "Creator", href: "https://github.com/hbivnm" },
      { name: "joshuawn", role: "The original idea of weapon-specific crosshairs", href: "https://www.teamfortress.tv/user/joshuawn" },
      { name: "Yusuke Kamiyamane", role: "Fugue icons (CC BY 3.0)", href: "http://p.yusukekamiyamane.com/" },
    ],
    links: [
      { label: "Source on GitHub", href: "https://github.com/hbivnm/Venom-Crosshairs" },
      { label: "Wiki", href: "https://github.com/hbivnm/Venom-Crosshairs/wiki" },
      { label: "teamfortress.tv thread", href: "https://www.teamfortress.tv/62638/venom-crosshairs-weapon-crosshairs-made-easy" },
    ],
    faq: [
      {
        q: "Where do I unzip it?",
        a: "Anywhere except tf/custom. It writes its own files there when you press Install/Update.",
      },
      {
        q: "My crosshair didn't change.",
        a: "Close TF2 before installing, then set cl_crosshair_file \"\" in the console. An older weapon-crosshair folder in tf/custom can also get in the way: delete it or rename it to _VenomCrosshairsConfig.",
      },
      {
        q: "Malwarebytes flags it.",
        a: "It reports it as MachineLearning/Anomalous, a guess its scanner makes about many small programs. Exclude the VenomCrosshairs folder to use it.",
      },
    ],
  },
  {
    slug: "flat-textures",
    name: "Flat Textures",
    kind: "mod",
    category: "Textures",
    description: "Overhauls TF2's textures to be a flat color.",
    creator: "flewvar, JarateKing & Eduardobiscoito100",
    version: "2.5",
    href: "https://gamebanana.com/dl/1658611",
    format: "RAR archive",
    color: "#38bdf8",
    icon: "palette",
    card: "mods/flat-textures/after.webp",
    shots: [
      {
        type: "compare",
        title: "Before and after",
        caption: "The same room with the game's textures and with Flat Textures.",
        alt: "A concrete garage with TF2's normal textures, then with flat colours",
        before: "mods/flat-textures/before.webp",
        after: "mods/flat-textures/after.webp",
      },
    ],
    about: [
      "Flat Textures replaces TF2's world textures with flat colours. Maps keep their shape and colours, but walls and floors lose their detail.",
    ],
    credits: [
      { name: "flewvar", role: "Creator" },
      { name: "JarateKing", role: "Creator" },
      { name: "Eduardobiscoito100", role: "Creator" },
    ],
    faq: [
      {
        q: "The textures are back to normal on some servers.",
        a: "Servers that enforce sv_pure only allow the game's own textures, so custom ones don't load there.",
      },
    ],
  },
  {
    slug: "no-hats",
    name: "No Hats",
    kind: "mod",
    category: "Cosmetics",
    description: "Stops the game loading cosmetics, but keeps each merc's default headgear.",
    creator: "jeebsAU & Fedora31",
    version: "latest",
    href: "https://gamebanana.com/dl/1835175",
    gamebanana: 205768,
    format: "ZIP archive",
    contains: "vpk",
    color: "#fb923c",
    icon: "cap",
    card: "mods/no-hats/card.webp",
    shots: [
      {
        type: "compare",
        title: "Before and after",
        caption: "The same loadout: bunny ears without No Hats, the Engineer's own hard hat with it.",
        alt: "An Engineer in the loadout screen wearing bunny ears, then his default hard hat",
        before: "mods/no-hats/before.webp",
        after: "mods/no-hats/after.webp",
      },
    ],
    about: [
      "No Hats stops the game from loading cosmetics, so every player looks like their class. Each merc keeps their default headgear, so they still look like themselves.",
      "The download is the whole pack: no_hats_bgum.vpk is No Hats itself, and the other .vpk files beside it are optional extras.",
    ],
    credits: [
      { name: "jeebsAU", role: "Original author, kept it updated until December 2018", href: "https://gamebanana.com/members/1823298" },
      { name: "Fedora31", role: "Keeps the mod up to date", href: "https://gamebanana.com/members/1634531" },
      { name: "mechbgum", role: "Found how to swap hats for the default headgear" },
      { name: "sneed", role: "no_unusuals", href: "https://gamebanana.com/members/1643913" },
      { name: "gabrielwoj", role: "no_zombie_skins", href: "https://gamebanana.com/members/1303709" },
      { name: "Sloofy", role: "An easier way to keep no_unusuals up to date", href: "https://gamebanana.com/members/1625037" },
      { name: "pilso", role: "Made no_botkillers work in Casual", href: "https://gamebanana.com/members/1664112" },
    ],
    links: [{ label: "GameBanana page", href: "https://gamebanana.com/mods/205768" }],
    faq: [
      {
        q: "Which of the .vpk files do I need?",
        a: "Only no_hats_bgum.vpk. The others each hide something more if you want them to: unusual effects, weapon skins, festivizers, action items and so on. Its README says what each one does.",
      },
    ],
  },
  {
    slug: "lerp-15-2",
    name: "15.0 Lerp",
    kind: "snippet",
    category: "Network",
    description: "mastercomfig's network settings for projectile classes, copied 1:1: 15 ms of lerp instead of 100, so other players are drawn closer to where they really are.",
    creator: "iMicro",
    version: "15.0 ms",
    // mastercomfig 9.100.1's network settings (cfg/comfig/comfig.cfg) at its default
    // levels, as it sets them for Soldier, Pyro, Demoman and Medic: the general
    // network cvars, packet_size=large, bandwidth=2.0Mbps, packet_rate=standard
    // and net_projectiles (snapshot_buffer=off, cl_smooth 1).
    snippet: "net_maxpacketdrop 0;cl_timeout 60;cl_smoothtime .01;hud_escort_interp .01;cl_pred_optimize 2;net_queued_packet_thread 1;net_splitrate 1;net_chokeloop 1;cl_localnetworkbackdoor 0;host_limitlocal 1;net_compresspackets 1;net_compresspackets_minsize 200;net_maxroutable 1260;net_maxfragments 1260;net_maxcleartime .005;sdr NagleTime 4999;sdr SendBufferSize 1048576;rate 262144;net_splitpacket_maxrate 262144;sdr SendRateMin 262144;sdr SendRateMax 262144;cl_cmdrate 66;cl_updaterate 66;cl_interp_ratio 1;setinfo cl_interp_ratio 1;cl_interp .015;setinfo cl_interp .015;cl_smooth 1",
    color: "#facc15",
    icon: "signal",
    card: "mods/lerp-15-2/card.webp",
    shots: [
      {
        type: "image",
        title: "In the net_graph",
        caption: "The lerp readout in net_graph once it's set.",
        alt: "TF2's net_graph showing lerp at 15.0 ms",
        src: "mods/lerp-15-2/netgraph.png",
        pixel: true,
      },
    ],
    about: [
      "Lerp (interpolation) is how far behind the server the game draws other players, so it always has updates to blend between. TF2 leaves it at 100 ms. This sets it to 15 ms, about as low as it goes, so players on your screen are closer to where they really are.",
      "These are mastercomfig's network settings, copied 1:1 from what it sets for its projectile classes (Soldier, Pyro, Demoman and Medic) at its default levels: 66 updates a second each way, 2 Mbps of bandwidth, large packets and one update of lerp. mastercomfig gives its hitscan classes 30 ms instead; this keeps 15 ms on every class.",
      "With less to blend over, players can look a little choppier when packets are lost. It's a few lines of console commands, not a file for tf/custom: they go in your autoexec, which the game runs every time it starts.",
    ],
    credits: [
      { name: "iMicro", role: "Snippet", href: "https://github.com/WhyiMicro" },
      { name: "mastercomfig", role: "The network settings", href: "https://github.com/mastercomfig/mastercomfig" },
    ],
    links: [{ label: "mastercomfig's docs", href: "https://docs.mastercomfig.com" }],
    // mastercomfig, the most used TF2 config, runs its own autoexec and sets
    // lerp again on every class change, so it needs steps of its own.
    extraSteps: {
      id: "mastercomfig",
      title: "With mastercomfig",
      description: "mastercomfig sets your lerp itself, and its autoexec replaces yours. If you use it, do this instead.",
      steps: [
        {
          title: "Let it leave lerp alone",
          html: "In tf/cfg/overrides, open <code>modules.cfg</code> (make it if it isn't there) and add <code>snapshot_buffer=custom</code> on a line of its own. Otherwise mastercomfig sets its own lerp every time you pick a class.",
        },
        {
          title: "Paste it into its autoexec",
          html: "Paste the snippet into <code>autoexec.cfg</code> in that same overrides folder. mastercomfig's autoexec takes the place of tf/cfg/autoexec.cfg, so one there isn't run.",
        },
        {
          title: "Restart the game",
          text: "mastercomfig runs your overrides after its own settings. Type net_graph 1 in the console to see your lerp.",
        },
      ],
    },
    faq: [
      {
        q: "My lerp isn't 15.0.",
        a: "Something runs after your autoexec and sets it again. Class configs (tf/cfg/scout.cfg and the rest) run every time you pick that class, and config packs and some HUDs set lerp too. Search tf/cfg and tf/custom for cl_interp and take it out. mastercomfig does it on every class change: see With mastercomfig above.",
      },
      {
        q: "I use mastercomfig. Do I need this?",
        a: "Only for the hitscan classes. On Soldier, Pyro, Demoman and Medic mastercomfig already sets exactly this. Scout, Heavy, Engineer and Sniper get 30 ms from it: to have 15 ms on those too, follow With mastercomfig above.",
      },
      {
        q: "It works in my game but not on some servers.",
        a: "Servers can set limits on lerp (sv_client_min_interp_ratio and its friends), and the game keeps to them. There your lerp is the nearest the server allows.",
      },
      {
        q: "How do I check it?",
        a: "Type net_graph 1 in the console. The lerp it shows should read 15.0 ms.",
      },
    ],
  },
  {
    slug: "competitive-viewmodels",
    name: "Yttrium's Competitive Viewmodels",
    kind: "tool",
    category: "Viewmodels",
    description: "A customizable tool to hide weapon viewmodels selectively.",
    creator: "Yttrium",
    version: "1.4.1",
    href: "https://github.com/Yttrium-tYcLief/CompVMInstaller/releases/download/v1.4.1/CompVMInstaller_1.4.1.exe",
    color: "#f472b6",
    icon: "viewmodel",
    card: "mods/competitive-viewmodels/installer.png",
    cardFit: "contain",
    shots: [
      {
        type: "image",
        title: "The installer",
        caption: "Tick the viewmodels to hide for each class, with a preview above.",
        alt: "The Competitive Viewmodel Installer window with Scout's weapons listed",
        src: "mods/competitive-viewmodels/installer.png",
      },
    ],
    about: [
      "An installer for Yttrium's Competitive Viewmodels. Pick which weapons' viewmodels to hide and which to keep, and it puts the files in place for you.",
    ],
    credits: [{ name: "Yttrium", role: "Creator", href: "https://github.com/Yttrium-tYcLief" }],
    links: [
      { label: "Source on GitHub", href: "https://github.com/Yttrium-tYcLief/CompVMInstaller" },
      { label: "No Windows? Make it in your browser", href: "/app/tools/viewmodel-hider" },
    ],
  },
];

/** Everything on the Mods page, programs and snippets included; `kind` picks the install steps. */
export const mods = all;

/** Where an item's page is in the app. */
export const pageOf = (item: Tf2Mod) => `/app/mods/${item.slug}`;

/** "v1.4.1", but "beta 18.0" and "latest" as they are. */
export const versionLabel = (version: string) => (/^\d/.test(version) ? `v${version}` : version);

/** What an item's download is: what it says, or what its address ends in. */
export const formatOf = (item: Tf2Mod) => item.format ?? fileType(item.href);

/** What the download is, from its address. */
export function fileType(href = "") {
  if (href.endsWith(".vpk")) return "VPK file";
  if (href.endsWith(".zip")) return "ZIP archive";
  if (href.endsWith(".exe")) return "Windows installer";
  return "Download";
}

/** The site a download comes from, e.g. "github.com". */
export const sourceOf = (href: string) => new URL(href).hostname.replace(/^www\./, "");

export const installSteps = [
  {
    title: "Open your custom folder",
    text: "In Steam, right-click Team Fortress 2 → Manage → Browse local files, then open tf/custom.",
  },
  {
    title: "Drop the mod in",
    text: "Put the .vpk file, or the mod's folder from inside the .zip, straight into tf/custom.",
  },
  {
    title: "Restart the game",
    text: "TF2 reads custom files when it starts, so close it fully and launch it again.",
  },
];

export const snippetSteps = [
  {
    title: "Open your cfg folder",
    text: "In Steam, right-click Team Fortress 2 → Manage → Browse local files, then open tf/cfg.",
  },
  {
    title: "Paste it into autoexec.cfg",
    text: "Open autoexec.cfg in a text editor, or make it if it isn't there (check it isn't autoexec.cfg.txt), and paste the snippet on a line of its own at the end. A config of yours somewhere else that sets the same commands can undo it.",
  },
  {
    title: "Restart the game",
    text: "The autoexec runs when TF2 starts. Type net_graph 1 in the console to see your lerp.",
  },
];

export const toolSteps = [
  {
    title: "Download and open it",
    text: "Tools are programs rather than files for the game. Unzip it if it came zipped, then run it.",
  },
  {
    title: "Point it at TF2",
    text: "Let it find your Team Fortress 2 folder, or pick it yourself. It writes its files into tf/custom for you.",
  },
  {
    title: "Restart the game",
    text: "TF2 reads custom files when it starts, so close it fully and launch it again.",
  },
];

/** "A, B and C". */
const list = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** Everything iMicro made, as it's listed: kept from the data so a new one is never left out. */
const ownMods = list(all.filter((item) => item.creator === "iMicro").map((item) => item.name));

export const faq = [
  {
    q: "Where do TF2 mods go?",
    a: "In tf/custom inside the game's folder, usually Steam/steamapps/common/Team Fortress 2/tf/custom. Each mod is a .vpk file or a folder of its own.",
  },
  {
    q: "Can these get me banned?",
    a: "No. HUDs, crosshairs, textures and viewmodel settings are files the game itself loads from tf/custom; none of them read or change the game's memory. Some servers enforce sv_pure, which can stop custom textures and models from loading there.",
  },
  {
    q: "How do I remove a mod?",
    a: "Delete its .vpk or folder from tf/custom and restart the game.",
  },
  {
    q: "Who made these?",
    a: `${ownMods} are made by iMicro, who runs this site. Every other mod is the work of the creator named on its card, and downloads straight from their own page.`,
  },
  {
    q: "A mod stopped working after an update. What now?",
    a: "Game updates sometimes break HUDs and textures. Grab the latest version from the mod's card, and if that doesn't fix it, ask in the Discord.",
  },
];
