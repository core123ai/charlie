/**
 * Charlie's glass design system.
 *
 * Screens import only from here — never from an individual component file —
 * so the library stays a single, swappable surface.
 */

import './tokens.css'
import './base.css'
import './glass.css'

export { Icon } from './Icon'
export type { IconName, IconProps } from './Icon'

export { Button, IconButton } from './Button'
export type { ButtonProps, ButtonSize, ButtonVariant, IconButtonProps } from './Button'

export {
  Badge,
  Card,
  Chip,
  Divider,
  EmptyState,
  Panel,
  SectionLabel,
  Skeleton,
  Stat
} from './Surfaces'
export type {
  BadgeProps,
  BadgeTone,
  CardProps,
  ChipProps,
  EmptyStateProps,
  PanelProps,
  StatProps
} from './Surfaces'

export {
  CLASS_COLORS,
  ColorPicker,
  Field,
  Input,
  SearchInput,
  Select,
  Slider,
  Switch,
  Textarea
} from './Fields'
export type {
  FieldProps,
  InputProps,
  SearchInputProps,
  SelectProps,
  SliderProps,
  SwitchProps,
  TextareaProps
} from './Fields'

export { Progress, ProgressRing, Segmented, Tabs, Tooltip } from './Controls'
export type {
  ProgressProps,
  ProgressRingProps,
  SegmentedOption,
  SegmentedProps,
  TabsProps,
  TooltipProps
} from './Controls'

export { Confirm, Drawer, Modal } from './Modal'
export type { ConfirmProps, DrawerProps, ModalProps } from './Modal'

export { ToastProvider, useToast } from './Toast'
export type { ToastOptions, ToastTone } from './Toast'

export { clamp, cn, hexToRgbTriplet, nextId, readableOn } from './utils'
