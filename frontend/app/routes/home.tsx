import { RotateCcwIcon, ZapIcon } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Link, useRouteLoaderData } from "react-router";
import Logo from "~/components/logo";
import { buttonVariants } from "~/components/ui/button";
import ComponentParts from "~/features/landing/components/component-parts";
import FaultDemo from "~/features/landing/components/fault-demo";
import FracturedHeading from "~/features/landing/components/fractured-heading";
import LandingHeader from "~/features/landing/components/landing-header";
import RunsBoard from "~/features/landing/components/runs-board";
import StateList from "~/features/landing/components/state-list";
import {
  mountGlobe,
  type Globe,
  type GlobeFault,
} from "~/features/landing/globe";
import { mountHorizon } from "~/features/landing/horizon";
import { prefersReducedMotion, useReveal } from "~/features/landing/use-reveal";
import type { clientLoader as publicLoader } from "~/routes/public-layout";
import "~/features/landing/landing.css";

const REPOSITORY = "https://github.com/codeurjc-students/2026-INFRACTURE";
const PURPOSE =
  "Every system fails eventually. Infracture lets you choose when, where and how hard, on your own laptop, where the only thing at stake is a copy.";
const callToAction = buttonVariants({
  size: "lg",
  className: "h-12 px-6 text-base",
});

const step = (index: number) => ({ "--i": index }) as CSSProperties;
const delay = (ms: number) => ({ "--d": `${ms}ms` }) as CSSProperties;

export function meta() {
  return [
    { title: "Infracture" },
    {
      name: "description",
      content:
        "Design a distributed system, run it on Docker on your own machine, inject a fault and watch every dependency react.",
    },
  ];
}

export default function Home() {
  const user = useRouteLoaderData<typeof publicLoader>(
    "routes/public-layout",
  )?.user;
  const pageRef = useRef<HTMLDivElement>(null);
  const heroRef = useRef<HTMLElement>(null);
  const copyRef = useRef<HTMLDivElement>(null);
  const globeRef = useRef<HTMLCanvasElement>(null);
  const globe = useRef<Globe>(null);
  const [fault, setFault] = useState<GlobeFault>({ city: null, affected: 0 });
  const horizonRef = useRef<HTMLCanvasElement>(null);
  useReveal(pageRef);

  useEffect(() => {
    const reduceMotion = prefersReducedMotion();
    const mounted = mountGlobe({
      hero: heroRef.current!,
      canvas: globeRef.current!,
      copy: copyRef.current!,
      header: pageRef.current!.querySelector("header")!,
      reduceMotion,
      onFault: setFault,
    });
    globe.current = mounted;
    const unmountHorizon = mountHorizon(horizonRef.current!, reduceMotion);
    return () => {
      mounted.unmount();
      unmountHorizon();
    };
  }, []);

  return (
    <div className="landing theme-dark" ref={pageRef}>
      <meta name="theme-color" content="#0f0f19" />
      <LandingHeader />
      <main>
        <section
          className="hero"
          ref={heroRef}
          data-broken={fault.city !== null}
          aria-labelledby="hero-heading"
        >
          <canvas ref={globeRef} aria-hidden="true" />
          <div className="hero-copy wrap" ref={copyRef}>
            <FracturedHeading />
            <div className="hero-side">
              <p className="lead" data-load style={delay(460)}>
                Draw a distributed system, run it on your own machine and stop
                one part of it. Then watch who notices.
              </p>
              <div className="ctas" data-load style={delay(540)}>
                {user ? (
                  <Link to="/projects" className={callToAction}>
                    Open your projects
                  </Link>
                ) : (
                  <Link to="/register" className={callToAction}>
                    Start a project
                  </Link>
                )}
              </div>
            </div>
          </div>
          <div className="hero-foot wrap" data-load style={delay(900)}>
            <button
              type="button"
              className="fault-switch"
              onClick={() => globe.current?.toggle()}
            >
              <span className="knob" aria-hidden="true">
                {fault.city ? <RotateCcwIcon /> : <ZapIcon />}
              </span>
              {fault.city ? `Bring ${fault.city} back` : "Break a city"}
            </button>
            <p>
              {fault.city
                ? `${fault.affected} more cities feel it. Click any of them to break it instead.`
                : "Every city answers. Click any of them to break it."}
            </p>
          </div>
        </section>

        <section className="statement-sec wrap" aria-labelledby="why-heading">
          <h2 id="why-heading" className="sr-only">
            Why Infracture
          </h2>
          <div className="columns">
            <p className="statement is-filling">
              {PURPOSE.split(" ").map((word, index) => (
                <span key={index}>{word} </span>
              ))}
            </p>
            <div className="statement-side" data-reveal>
              <div>
                <strong>Docker</strong>One isolated network per run, removed
                when you stop it.
              </div>
              <div>
                <strong>0 cloud accounts</strong>Your experiments stay on your
                machine.
              </div>
              <div>
                <strong>0.1.0 in development</strong>Open source, and still
                growing.
              </div>
            </div>
          </div>
        </section>

        <FaultDemo />

        <section className="states" aria-labelledby="states-heading">
          <div className="wrap">
            <div className="columns">
              <h2 className="head states-head" id="states-heading" data-reveal>
                Cold until something breaks
              </h2>
              <p className="states-intro" data-reveal style={step(1)}>
                Colour in Infracture only ever means state. A healthy system is
                grey, and heat shows up exactly where it hurts. Every state also
                carries its icon and its word.
              </p>
            </div>
            <StateList />
          </div>
        </section>

        <section
          className="components wrap"
          id="components"
          aria-labelledby="components-heading"
        >
          <div className="comp-head">
            <h2 className="head" id="components-heading" data-reveal>
              Six components, on purpose
            </h2>
            <p data-reveal style={step(1)}>
              No free-form YAML. Each one has a contract the backend checks
              before anything starts. Click any of them to break it, or{" "}
              <Link className="link" to="/catalogue">
                open component catalogue
              </Link>
              .
            </p>
          </div>
          <ComponentParts />
        </section>

        <section className="runs" id="runs" aria-labelledby="runs-heading">
          <div className="wrap runs-head">
            <h2 className="head" id="runs-heading" data-reveal>
              Every run is kept
            </h2>
            <p data-reveal style={step(1)}>
              Each execution starts from an exact revision and keeps an
              immutable snapshot of it. Logs stay for 7 days, events and metrics
              for 30.{" "}
              {user ? (
                <Link className="link" to="/history">
                  Execution history
                </Link>
              ) : (
                "Open any example below."
              )}
            </p>
          </div>
          <RunsBoard />
        </section>
      </main>

      <footer className="site-foot">
        <canvas ref={horizonRef} aria-hidden="true" />
        <div className="foot-main wrap">
          <div>
            <h2 className="foot-title">Build it. Break it. Understand it.</h2>
            <div className="foot-legal">
              <p>A final-degree project at Universidad Rey Juan Carlos</p>
              <p>
                <span>© 2026 Infracture</span>
                <a href={`${REPOSITORY}/blob/main/LICENSE`}>Apache 2.0</a>
              </p>
            </div>
          </div>
          <nav className="foot-nav" aria-label="Footer">
            <div>
              <h3>Explore</h3>
              <ul>
                {user && (
                  <li>
                    <Link to="/projects">Your projects</Link>
                  </li>
                )}
                <li>
                  <Link to="/discover">Discover projects</Link>
                </li>
                <li>
                  <Link to="/catalogue">Catalogue</Link>
                </li>
              </ul>
            </div>
            <div>
              <h3>Project</h3>
              <ul>
                <li>
                  <a href={`${REPOSITORY}/tree/main/docs`}>Documentation</a>
                </li>
                <li>
                  <a href={`${REPOSITORY}/blob/main/CHANGELOG.md`}>Changelog</a>
                </li>
                <li>
                  <a href={REPOSITORY}>GitHub</a>
                </li>
              </ul>
            </div>
          </nav>
        </div>
        <div className="foot-mark wrap" aria-hidden="true">
          <Logo part="name" />
        </div>
      </footer>
    </div>
  );
}
