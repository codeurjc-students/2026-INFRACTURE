import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import FracturedText from "~/components/fractured-text";
import Logo from "~/components/logo";
import { mountHeatValley, type HeatValley } from "../heat-valley";
import "../auth.css";

const PENDING_PULSE_MS = 420;

type AuthLayoutProps = {
  title: string;
  // The answer to the last attempt, when it failed.
  failure?: { error: string };
  pending: boolean;
  children: ReactNode;
};

// The form stands in the cold part of a valley of heat. Typing sends waves through it, and a failed attempt
// breaks the title and heats everything up until the visitor corrects the form.
export default function AuthLayout({
  title,
  failure,
  pending,
  children,
}: AuthLayoutProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const contentRef = useRef<HTMLElement>(null);
  const valley = useRef<HeatValley>(null);
  const [corrected, setCorrected] = useState<{ error: string }>();
  const broken = failure !== undefined && failure !== corrected && !pending;

  useEffect(() => {
    const mounted = mountHeatValley(canvasRef.current!, contentRef.current!);
    valley.current = mounted;
    return mounted.unmount;
  }, []);

  useEffect(() => valley.current!.setBroken(broken), [broken]);

  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => valley.current!.pulse(), PENDING_PULSE_MS);
    return () => clearInterval(timer);
  }, [pending]);

  return (
    <div className="auth theme-dark" data-broken={broken}>
      <meta name="theme-color" content="#0f0f19" />
      <canvas ref={canvasRef} aria-hidden="true" />
      <header>
        <Link to="/" aria-label="Infracture home">
          <Logo className="h-6 w-auto" />
        </Link>
      </header>
      <main
        ref={contentRef}
        onInput={() => {
          setCorrected(failure);
          valley.current!.pulse();
        }}
      >
        <h1>
          <FracturedText lines={[title]} />
        </h1>
        {children}
      </main>
    </div>
  );
}
