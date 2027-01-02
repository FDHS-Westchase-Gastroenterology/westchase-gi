import { cn } from "cn";
import {
  Activity,
  Archive,
  ArrowRight as LucideArrowRight,
  Calendar,
  CalendarCheck,
  CalendarOff,
  CalendarX,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleHelp,
  ClipboardCheck,
  Clock,
  Download,
  Ellipsis,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Globe,
  GripVertical,
  Heart,
  Home,
  ListFilter,
  LogOut,
  Mail,
  MapPin,
  Maximize,
  Menu,
  MessageSquare,
  MessageSquareText,
  Minus,
  PanelLeft,
  Phone,
  PhoneMissed,
  PhoneOff,
  Plus,
  Printer,
  Repeat,
  RotateCcw,
  Search,
  Settings,
  Star as LucideStar,
  Undo2,
  User,
  Users,
  Voicemail,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { LucideProps } from "lucide-react";

export type IconProps = LucideProps;

/** "Forward" arrow: mirrors under RTL so it always points in reading direction. */
export function ArrowRight({ className, ...props }: IconProps) {
  return <LucideArrowRight className={cn("rtl:-scale-x-100", className)} {...props} />;
}

/** Filled star rating mark. */
export function Star({ fill = "currentColor", strokeWidth = 0, ...props }: IconProps) {
  return <LucideStar fill={fill} strokeWidth={strokeWidth} {...props} />;
}

/** Brand mark (removed from lucide-react v1). */
export function Facebook({ strokeWidth = 2, ...props }: IconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      <path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z" />
    </svg>
  );
}

export {
  Activity,
  Archive,
  Calendar,
  CalendarCheck,
  CalendarOff,
  CalendarX,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleHelp,
  ClipboardCheck,
  Clock,
  Download,
  Ellipsis,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Globe,
  GripVertical,
  Heart,
  Home,
  ListFilter,
  LogOut,
  Mail,
  MapPin,
  Maximize,
  Menu,
  MessageSquare,
  MessageSquareText,
  Minus,
  PanelLeft,
  Phone,
  PhoneMissed,
  PhoneOff,
  Plus,
  Printer,
  Repeat,
  RotateCcw,
  Search,
  Settings,
  Undo2,
  User,
  Users,
  Voicemail,
  X,
  ZoomIn,
  ZoomOut,
};
