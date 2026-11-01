import { motion, useReducedMotion, useScroll, useSpring, useTransform } from 'framer-motion';
import { Link } from 'react-router-dom';
import { cn } from '@/lib/utils';

export function Logo({ className, withText = true }: { className?: string; withText?: boolean }) {
  return (
    <Link to="/" className={cn('inline-flex items-center gap-3', className)} aria-label="Alta Decants — início">
      <img src="/logo.svg" alt="" className="size-9" />
      {withText && <span className="display text-lg tracking-[0.2em] text-gold-light">ALTA DECANTS</span>}
    </Link>
  );
}

/**
 * Assinatura visual: a régua de ml que acompanha a home inteira.
 * O dourado sobe conforme a página é percorrida, como um frasco sendo decantado.
 */
export function MlRuler() {
  const reduce = useReducedMotion();
  const { scrollYProgress } = useScroll();
  const smooth = useSpring(scrollYProgress, { stiffness: 80, damping: 24, mass: 0.4 });
  const height = useTransform(reduce ? scrollYProgress : smooth, [0, 1], ['0%', '100%']);
  const marks = [100, 80, 60, 40, 20, 0];
  return (
    <div aria-hidden className="pointer-events-none fixed top-24 bottom-8 left-5 z-20 hidden w-14 xl:block">
      <div className="ml-ticks relative h-full w-3.5">
        <motion.div style={{ height }} className="absolute bottom-0 left-0 w-[3px] bg-gradient-to-t from-primary to-gold-light" />
      </div>
      <div className="absolute inset-y-0 left-5 flex flex-col justify-between">
        {marks.map((mark) => (
          <span key={mark} className="tabular -my-1.5 text-[10px] text-muted-foreground">
            {mark}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Frasco graduado: mostra a proporção do volume em relação ao maior decant da linha. */
export function Vial({ ml, max = 30, className }: { ml: number; max?: number; className?: string }) {
  const fill = Math.max(8, Math.min(100, (ml / max) * 100));
  return (
    <span aria-hidden className={cn('relative inline-block h-8 w-3 rounded-b-[3px] rounded-t-[1px] border border-primary/60', className)}>
      <span className="absolute inset-x-0 bottom-0 rounded-b-[2px] bg-gradient-to-t from-primary to-gold-light" style={{ height: `${fill}%` }} />
    </span>
  );
}

export function BottleMark({ className }: { className?: string }) {
  return <img src="/logo.svg" alt="" className={cn('size-20 opacity-60', className)} />;
}
