import type { SVGProps } from "react";

/** The stars of Fusion's logo as a one-color icon, where the full logo would be too much. */
export function FusionIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="210 210 1520 1520" fill="currentColor" aria-hidden {...props}>
      <path
        d="M1110 483Q1201 969 1680 1062Q1201 1154 1110 1640Q1018 1154 538 1062Q1018 969 1110 483ZM673 294Q714 494 928 532Q714 570 673 771Q632 570 418 532Q632 494 673 294ZM462 610Q496 774 673 805Q496 836 462 1000Q428 836 252 805Q428 774 462 610Z"
        stroke="currentColor"
        strokeWidth="50"
        strokeLinejoin="round"
      />
    </svg>
  );
}
