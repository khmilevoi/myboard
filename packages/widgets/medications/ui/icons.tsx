import { FlaskConical, Pill, SprayCan, Droplet, Syringe, Tablets } from 'lucide-react'
import type { MedForm } from 'module-medications/domain/medication'
import { reatomMemo } from 'widget-sdk/reatom/reatom-memo'

type IconProps = { size?: number; className?: string }

/** The design's capsule glyph (lucide has none): a rounded bar split in two. */
export const CapsuleIcon = reatomMemo<IconProps>(
  ({ size = 16, className }) => (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={className}
    >
      <rect x="2" y="8" width="20" height="8" rx="4" />
      <path d="M12 8v8" />
    </svg>
  ),
  'CapsuleIcon',
)

/** The med's form as the design draws it in a row's tile. */
export const FormIcon = reatomMemo<IconProps & { form: MedForm }>(
  ({ form, size = 16, className }) => {
    const props = { size, className, 'aria-hidden': true } as const
    switch (form) {
      case 'tablet':
        return <Pill {...props} />
      case 'capsule':
        return <CapsuleIcon size={size} className={className} />
      case 'spray':
        return <SprayCan {...props} />
      case 'drops':
        return <Droplet {...props} />
      case 'injection':
        return <Syringe {...props} />
      case 'liquid':
        return <FlaskConical {...props} />
      default:
        return <Tablets {...props} />
    }
  },
  'FormIcon',
)
