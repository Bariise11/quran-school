import { GeometricPattern } from "../_components/geometric-pattern";
import { Logo } from "../_components/logo";

// The green side of the login page. On a computer it is the left half of the
// screen; on a phone it is a compact header above the form.
export function BrandPanel() {
  return (
    <aside
      aria-label="About Quran School"
      className="relative overflow-hidden bg-brand text-brand-foreground lg:flex lg:w-1/2 lg:flex-col lg:justify-between"
    >
      <GeometricPattern id="login-lattice" className="text-gold opacity-25" />
      {/* a soft glow in the corner, for depth */}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,rgba(201,162,74,0.16),transparent_60%)]" />

      <div className="relative flex items-center gap-3 px-6 pt-7 lg:p-14">
        <Logo className="size-10 shrink-0 text-brand-foreground lg:size-12" />
        <span className="font-heading text-2xl font-semibold tracking-tight lg:text-3xl">
          Quran School
        </span>
      </div>

      <div className="relative px-6 pb-12 pt-3 lg:p-14">
        <div className="hidden h-px w-16 bg-gold lg:mb-8 lg:block" />
        <p className="max-w-lg text-sm leading-relaxed text-balance text-brand-muted lg:font-heading lg:text-4xl lg:leading-tight lg:text-brand-foreground">
          Helping students memorize and revise, with teachers guiding every step.
        </p>
      </div>
    </aside>
  );
}
