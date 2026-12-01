import type { ComponentType, SVGProps } from "react";
import {
  Accessibility,
  ArrowUpDown,
  BookOpen,
  BriefcaseBusiness,
  CalendarDays,
  CalendarClock,
  ChartNoAxesCombined,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ChevronsLeft,
  ChevronsRight,
  CircleAlert,
  CircleCheck,
  CircleHelp,
  Clock3,
  Copy,
  Download,
  Ellipsis,
  EllipsisVertical,
  ExternalLink,
  Eye,
  FilePenLine,
  FileSpreadsheet,
  FileText,
  FileType2,
  Filter,
  Folder,
  FolderOpen,
  GraduationCap,
  History,
  House,
  Image,
  Info,
  Laptop,
  Lock,
  Mail,
  Minus,
  Moon,
  Palette,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Sun,
  Trash2,
  Upload,
  UserRound,
  UserRoundSearch,
  UsersRound,
  X,
  type LucideIcon,
} from "lucide-react";
import { cn } from "../../../lib/utils";

export type SystemIconProps = SVGProps<SVGSVGElement> & { size?: number };

function staticIcon(Icon: LucideIcon): ComponentType<SystemIconProps> {
  return function SystemIcon({ className, size = 16, ...props }) {
    return (
      <Icon
        {...props}
        data-system-icon=""
        size={size}
        className={cn("shrink-0 align-middle", className)}
      />
    );
  };
}

export const LuAccessibility = staticIcon(Accessibility);
export const LuArrowUpDown = staticIcon(ArrowUpDown);
export const LuBookOpen = staticIcon(BookOpen);
export const LuBriefcaseBusiness = staticIcon(BriefcaseBusiness);
export const LuCalendarClock = staticIcon(CalendarClock);
export const LuCalendarDays = staticIcon(CalendarDays);
export const LuChartNoAxesCombined = staticIcon(ChartNoAxesCombined);
export const LuCheck = staticIcon(Check);
export const LuChevronDown = staticIcon(ChevronDown);
export const LuChevronUp = staticIcon(ChevronUp);
export const LuCopy = staticIcon(Copy);
export const LuChevronRight = staticIcon(ChevronRight);
export const LuCircleAlert = staticIcon(CircleAlert);
export const LuCircleCheck = staticIcon(CircleCheck);
export const LuCircleHelp = staticIcon(CircleHelp);
export const LuClock3 = staticIcon(Clock3);
export const LuCloudUpload = staticIcon(Upload);
export const LuDownload = staticIcon(Download);
export const LuEllipsis = staticIcon(Ellipsis);
export const LuEllipsisVertical = staticIcon(EllipsisVertical);
export const LuExternalLink = staticIcon(ExternalLink);
export const LuEye = staticIcon(Eye);
export const LuFilePenLine = staticIcon(FilePenLine);
export const LuFileSpreadsheet = staticIcon(FileSpreadsheet);
export const LuFileText = staticIcon(FileText);
export const LuFileType2 = staticIcon(FileType2);
export const LuFilterX = staticIcon(Filter);
export const LuFolder = staticIcon(Folder);
export const LuFolderOpen = staticIcon(FolderOpen);
export const LuGraduationCap = staticIcon(GraduationCap);
export const LuHistory = staticIcon(History);
export const LuHouse = staticIcon(House);
export const LuImage = staticIcon(Image);
export const LuInfo = staticIcon(Info);
export const LuLock = staticIcon(Lock);
export const LuMail = staticIcon(Mail);
export const LuMinus = staticIcon(Minus);
export const LuMonitor = staticIcon(Laptop);
export const LuMoon = staticIcon(Moon);
export const LuPanelLeftClose = staticIcon(ChevronsLeft);
export const LuPanelLeftOpen = staticIcon(ChevronsRight);
export const LuPalette = staticIcon(Palette);
export const LuPencil = staticIcon(Pencil);
export const LuPlay = staticIcon(Play);
export const LuPlus = staticIcon(Plus);
export const LuRefreshCw = staticIcon(RefreshCw);
export const LuSearch = staticIcon(Search);
export const LuSettings2 = staticIcon(Settings);
export const LuShieldCheck = staticIcon(ShieldCheck);
export const LuSun = staticIcon(Sun);
export const LuTrash2 = staticIcon(Trash2);
export const LuUpload = staticIcon(Upload);
export const LuUserRound = staticIcon(UserRound);
export const LuUserRoundSearch = staticIcon(UserRoundSearch);
export const LuUsersRound = staticIcon(UsersRound);
export const LuX = staticIcon(X);
