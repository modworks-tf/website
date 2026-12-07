import type { IconDefinition } from "@fortawesome/fontawesome-common-types"
import {
  faArrowLeft,
  faArrowRight,
  faArrowUpRightFromSquare,
  faBars,
  faCheck,
  faChevronDown,
  faChevronLeft,
  faChevronRight,
  faChevronUp,
  faChartSimple,
  faCode,
  faComments,
  faCopy,
  faCrosshairs,
  faCube,
  faDownload,
  faEnvelope,
  faEyeSlash,
  faGhost,
  faBurst,
  faSprayCan,
  faPlus,
  faHand,
  faHatCowboy,
  faMagnifyingGlass,
  faCircleQuestion,
  faMicrophone,
  faMoon,
  faMusic,
  faShieldHalved,
  faPalette,
  faPuzzlePiece,
  faSliders,
  faWrench,
  faXmark,
  faBolt,
  faBullseye,
  faSignal,
  faPlug,
  faVolumeHigh,
  faWandMagicSparkles,
} from "@fortawesome/free-solid-svg-icons"
import { faDiscord, faSteam } from "@fortawesome/free-brands-svg-icons"

export interface IconProps extends React.SVGProps<SVGSVGElement> {
  /** Ignored: Font Awesome's solid set has one weight. Kept so callers needn't care. */
  weight?: string
}

export type Icon = (props: IconProps) => React.ReactElement

/**
 * A Font Awesome icon drawn as inline SVG, the same set Cryptic's menu uses.
 * It's 1em square unless a size class says otherwise, and takes the text colour.
 */
function fa(definition: IconDefinition): Icon {
  const [width, height, , , path] = definition.icon
  const paths = Array.isArray(path) ? path : [path]
  return function FaIcon({ weight: _weight, ...props }: IconProps) {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox={`0 0 ${width} ${height}`}
        width="1em"
        height="1em"
        fill="currentColor"
        aria-hidden="true"
        focusable="false"
        {...props}
      >
        {paths.map((d, i) => (
          <path key={i} d={d} />
        ))}
      </svg>
    )
  }
}

export const AppWindowIcon = fa(faSliders)
export const ArrowLeftIcon = fa(faArrowLeft)
export const ArrowRightIcon = fa(faArrowRight)
export const ArrowUpRightIcon = fa(faArrowUpRightFromSquare)
export const BaseballCapIcon = fa(faHatCowboy)
export const CaretDownIcon = fa(faChevronDown)
export const CaretLeftIcon = fa(faChevronLeft)
export const CaretRightIcon = fa(faChevronRight)
export const CaretUpIcon = fa(faChevronUp)
export const ChatsCircleIcon = fa(faComments)
export const CheckIcon = fa(faCheck)
export const CodeIcon = fa(faCode)
export const CopyIcon = fa(faCopy)
export const CrosshairIcon = fa(faCrosshairs)
export const CubeIcon = fa(faCube)
export const DiscordLogoIcon = fa(faDiscord)
export const DownloadSimpleIcon = fa(faDownload)
export const EnvelopeSimpleIcon = fa(faEnvelope)
export const EyeSlashIcon = fa(faEyeSlash)
export const QuestionIcon = fa(faCircleQuestion)
export const MagnifyingGlassIcon = fa(faMagnifyingGlass)
export const PaletteIcon = fa(faPalette)
export const PlusIcon = fa(faPlus)
export const PuzzlePieceIcon = fa(faPuzzlePiece)
export const SidebarSimpleIcon = fa(faBars)
export const SteamLogoIcon = fa(faSteam)
export const WrenchIcon = fa(faWrench)
export const XIcon = fa(faXmark)

/**
 * Icons by name, for data files: each mod, tool and card names its own.
 */
export const named = {
  menu: fa(faSliders),
  crosshair: fa(faCrosshairs),
  scope: fa(faBullseye),
  palette: fa(faPalette),
  cap: fa(faHatCowboy),
  viewmodel: fa(faEyeSlash),
  ghost: fa(faGhost),
  burst: fa(faBurst),
  spray: fa(faSprayCan),
  hand: fa(faHand),
  plug: fa(faPlug),
  wand: fa(faWandMagicSparkles),
  bolt: fa(faBolt),
  code: fa(faCode),
  volume: fa(faVolumeHigh),
  discord: fa(faDiscord),
  mail: fa(faEnvelope),
  mic: fa(faMicrophone),
  cube: fa(faCube),
  signal: fa(faSignal),
  question: fa(faCircleQuestion),
  sky: fa(faMoon),
  shield: fa(faShieldHalved),
  chart: fa(faChartSimple),
  music: fa(faMusic),
} satisfies Record<string, Icon>

export type IconName = keyof typeof named
