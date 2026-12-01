
import type { IconHandle } from "@animateicons/react";
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  type ComponentType,
  type HTMLAttributes,
  type RefAttributes,
} from "react";
import {
  AccessibilityIcon,
  BookOpenIcon,
  CalendarIcon,
  ChartNoAxesCombinedIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronsLeftIcon,
  ChevronsRightIcon,
  CircleCheckIcon,
  DownloadIcon,
  EllipsisIcon,
  EllipsisVerticalIcon,
  ExternalLinkIcon,
  EyeIcon,
  FileTextIcon,
  FilterIcon,
  FolderIcon,
  FolderOpenIcon,
  HouseIcon,
  ImageIcon,
  InfoIcon,
  LaptopIcon,
  LockIcon,
  MailIcon,
  MinusIcon,
  MoonIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  SettingsIcon,
  ShieldCheckIcon,
  SunIcon,
  Trash2Icon,
  TriangleAlertIcon,
  UploadIcon,
  UserRoundIcon,
  UserRoundSearchIcon,
  UsersRoundIcon,
  XIcon,
} from "@animateicons/react/lucide";
import {
  ArrowUpDown,
  BriefcaseBusiness,
  CalendarDays,
  CircleHelp,
  Clock3,
  FilePenLine,
  FileType2,
  GraduationCap,
  History,
  ChevronUp,
  Copy,
  Palette,
} from "lucide-react";

import { useReducedMotionPreference } from "../../../lib/hooks/use-reduced-motion-preference";
import { cn } from "../../../lib/utils";
import { useIconInteractionState } from "./icon-interaction";

export type SystemIconProps = {
  size?: number;
  color?: string;
  className?: string;
  animated?: boolean;
  duration?: number;
};

export type SystemIconHandle = IconHandle;

type AnimatedIconComponent = ComponentType<
  {
    size?: number;
    color?: string;
    className?: string;
    duration?: number;
    isAnimated?: boolean;
  } & HTMLAttributes<HTMLDivElement> &
    RefAttributes<IconHandle>
>;

function animatedIcon(Icon: AnimatedIconComponent) {
  return forwardRef<IconHandle, SystemIconProps>(function SystemAnimatedIcon(
    { animated, className, size = 16, ...props },
    forwardedRef,
  ) {
    const interactionActive = useIconInteractionState();
    const reduceMotion = useReducedMotionPreference();
    const iconRef = useRef<IconHandle>(null);
    const shouldAnimate = animated ?? interactionActive !== null;

    useImperativeHandle(forwardedRef, () => ({
      startAnimation: () => iconRef.current?.startAnimation(),
      stopAnimation: () => iconRef.current?.stopAnimation(),
    }));

    useEffect(() => {
      if (!shouldAnimate || reduceMotion) {
        iconRef.current?.stopAnimation();
        return;
      }

      if (interactionActive) iconRef.current?.startAnimation();
      else iconRef.current?.stopAnimation();
    }, [interactionActive, reduceMotion, shouldAnimate]);

    return (
      <Icon
        ref={iconRef}
        {...props}
        data-system-icon=""
        size={size}
        isAnimated={false}
        className={cn("shrink-0 align-middle", className)}
      />
    );
  });
}

type StaticIconComponent = ComponentType<
  {
    size?: number;
    color?: string;
    className?: string;
  } & HTMLAttributes<SVGElement>
>;

function staticIcon(Icon: StaticIconComponent) {
  return function SystemStaticIcon(props: SystemIconProps) {
    const { animated, duration, className, size = 16, ...rest } = props;
    void animated;
    void duration;
    const svgProps = rest as unknown as HTMLAttributes<SVGElement>;

    return (
      <Icon
        {...svgProps}
        data-system-icon=""
        size={size}
        className={cn("shrink-0 align-middle", className)}
      />
    );
  };
}

export const LuAccessibility = /* @__PURE__ */ animatedIcon(AccessibilityIcon);
export const LuArrowUpDown = /* @__PURE__ */ staticIcon(ArrowUpDown);
export const LuBookOpen = /* @__PURE__ */ animatedIcon(BookOpenIcon);
export const LuBriefcaseBusiness =
  /* @__PURE__ */ staticIcon(BriefcaseBusiness);
export const LuCalendarClock = /* @__PURE__ */ animatedIcon(CalendarIcon);
export const LuCalendarDays = /* @__PURE__ */ staticIcon(CalendarDays);
export const LuChartNoAxesCombined = /* @__PURE__ */ animatedIcon(
  ChartNoAxesCombinedIcon,
);
export const LuCheck = /* @__PURE__ */ animatedIcon(CheckIcon);
export const LuChevronDown = /* @__PURE__ */ animatedIcon(ChevronDownIcon);
export const LuChevronUp = /* @__PURE__ */ staticIcon(ChevronUp);
export const LuCopy = /* @__PURE__ */ staticIcon(Copy);
export const LuChevronRight = /* @__PURE__ */ animatedIcon(ChevronRightIcon);
export const LuCircleAlert = /* @__PURE__ */ animatedIcon(TriangleAlertIcon);
export const LuCircleCheck = /* @__PURE__ */ animatedIcon(CircleCheckIcon);
export const LuCircleHelp = /* @__PURE__ */ staticIcon(CircleHelp);
export const LuClock3 = /* @__PURE__ */ staticIcon(Clock3);
export const LuCloudUpload = /* @__PURE__ */ animatedIcon(UploadIcon);
export const LuDownload = /* @__PURE__ */ animatedIcon(DownloadIcon);
export const LuEllipsis = /* @__PURE__ */ animatedIcon(EllipsisIcon);
export const LuEllipsisVertical =
  /* @__PURE__ */ animatedIcon(EllipsisVerticalIcon);
export const LuExternalLink = /* @__PURE__ */ animatedIcon(ExternalLinkIcon);
export const LuEye = /* @__PURE__ */ animatedIcon(EyeIcon);
export const LuFilePenLine = /* @__PURE__ */ staticIcon(FilePenLine);
export const LuFileSpreadsheet = /* @__PURE__ */ animatedIcon(FileTextIcon);
export const LuFileText = /* @__PURE__ */ animatedIcon(FileTextIcon);
export const LuFileType2 = /* @__PURE__ */ staticIcon(FileType2);
export const LuFilterX = /* @__PURE__ */ animatedIcon(FilterIcon);
export const LuFolder = /* @__PURE__ */ animatedIcon(FolderIcon);
export const LuFolderOpen = /* @__PURE__ */ animatedIcon(FolderOpenIcon);
export const LuGraduationCap = /* @__PURE__ */ staticIcon(GraduationCap);
export const LuHistory = /* @__PURE__ */ staticIcon(History);
export const LuHouse = /* @__PURE__ */ animatedIcon(HouseIcon);
export const LuImage = /* @__PURE__ */ animatedIcon(ImageIcon);
export const LuInfo = /* @__PURE__ */ animatedIcon(InfoIcon);
export const LuLock = /* @__PURE__ */ animatedIcon(LockIcon);
export const LuMail = /* @__PURE__ */ animatedIcon(MailIcon);
export const LuMinus = /* @__PURE__ */ animatedIcon(MinusIcon);
export const LuMonitor = /* @__PURE__ */ animatedIcon(LaptopIcon);
export const LuMoon = /* @__PURE__ */ animatedIcon(MoonIcon);
export const LuPanelLeftClose = /* @__PURE__ */ animatedIcon(ChevronsLeftIcon);
export const LuPanelLeftOpen = /* @__PURE__ */ animatedIcon(ChevronsRightIcon);
export const LuPalette = /* @__PURE__ */ staticIcon(Palette);
export const LuPencil = /* @__PURE__ */ animatedIcon(PencilIcon);
export const LuPlay = /* @__PURE__ */ animatedIcon(PlayIcon);
export const LuPlus = /* @__PURE__ */ animatedIcon(PlusIcon);
export const LuRefreshCw = /* @__PURE__ */ animatedIcon(RefreshCwIcon);
export const LuSearch = /* @__PURE__ */ animatedIcon(SearchIcon);
export const LuSettings2 = /* @__PURE__ */ animatedIcon(SettingsIcon);
export const LuShieldCheck = /* @__PURE__ */ animatedIcon(ShieldCheckIcon);
export const LuSun = /* @__PURE__ */ animatedIcon(SunIcon);
export const LuTrash2 = /* @__PURE__ */ animatedIcon(Trash2Icon);
export const LuUpload = /* @__PURE__ */ animatedIcon(UploadIcon);
export const LuUserRound = /* @__PURE__ */ animatedIcon(UserRoundIcon);
export const LuUserRoundSearch =
  /* @__PURE__ */ animatedIcon(UserRoundSearchIcon);
export const LuUsersRound = /* @__PURE__ */ animatedIcon(UsersRoundIcon);
export const LuX = /* @__PURE__ */ animatedIcon(XIcon);
