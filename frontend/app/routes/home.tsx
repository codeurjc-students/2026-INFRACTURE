import { ArrowRightIcon } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Link, useRouteLoaderData } from "react-router";
import FracturedText from "~/components/fractured-text";
import Logo from "~/components/logo";
import ComponentParts from "~/features/landing/components/component-parts";
import FaultDemo from "~/features/landing/components/fault-demo";
import LandingHeader from "~/features/landing/components/landing-header";
import SpareComparison from "~/features/landing/components/spare-comparison";
import { mountGlobe } from "~/features/landing/globe";
import { mountHorizon } from "~/features/landing/horizon";
import { prefersReducedMotion, useReveal } from "~/features/landing/use-reveal";
import type { clientLoader as publicLoader } from "~/routes/public-layout";
import "~/features/landing/landing.css";

const REPOSITORY = "https://github.com/codeurjc-students/2026-INFRACTURE";
const HEADLINE = ["Break it before", "production does."];
const PURPOSE =
  "Every system fails eventually. Infracture lets you choose when, where and how hard, on your own laptop, where the only thing at stake is a copy.";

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
  const [brokenCity, setBrokenCity] = useState<string | null>(null);
  const horizonRef = useRef<HTMLCanvasElement>(null);
  useReveal(pageRef);

  useEffect(() => {
    const reduceMotion = prefersReducedMotion();
    const unmountGlobe = mountGlobe({
      hero: heroRef.current!,
      canvas: globeRef.current!,
      copy: copyRef.current!,
      header: pageRef.current!.querySelector("header")!,
      reduceMotion,
      onFault: setBrokenCity,
    });
    const unmountHorizon = mountHorizon(horizonRef.current!, reduceMotion);
    return () => {
      unmountGlobe();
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
          data-broken={brokenCity !== null}
          aria-labelledby="hero-heading"
        >
          <canvas ref={globeRef} aria-hidden="true" />
          <div className="hero-copy wrap" ref={copyRef}>
            <h1 id="hero-heading">
              <FracturedText lines={HEADLINE} />
            </h1>
            <div className="hero-side">
              <p className="lead" data-load style={delay(460)}>
                Draw a distributed system, run it on your own machine and stop
                one part of it. Then watch who notices.
              </p>
              <div className="ctas" data-load style={delay(540)}>
                <Link to={user ? "/projects" : "/register"} className="hero-go">
                  {user ? "Open your projects" : "Start a project"}
                  <span className="line" aria-hidden="true" />
                  <ArrowRightIcon aria-hidden="true" />
                </Link>
              </div>
            </div>
          </div>
        </section>

        <section className="statement-sec wrap" aria-labelledby="why-heading">
          <h2 id="why-heading" className="sr-only">
            Why Infracture
          </h2>
          <p className="statement is-filling">
            {PURPOSE.split(" ").map((word, index) => (
              <span key={index}>{word} </span>
            ))}
          </p>
        </section>

        <FaultDemo />

        <section
          className="chapter wrap"
          id="components"
          aria-labelledby="components-heading"
        >
          <h2 className="head" id="components-heading" data-reveal>
            Build it from six pieces
          </h2>
          <p className="chapter-intro" data-reveal style={step(1)}>
            Each one runs as a real container. Click any of them to break it.
          </p>
          <ComponentParts />
        </section>

        <section
          className="chapter wrap"
          id="runs"
          aria-labelledby="runs-heading"
        >
          <h2 className="head" id="runs-heading" data-reveal>
            Add a spare and break it again
          </h2>
          <p className="chapter-intro" data-reveal style={step(1)}>
            The same twenty requests, with the catalog down both times. Every
            run is kept, so you can compare yours too.
            {user && (
              <>
                {" "}
                <Link className="link" to="/history">
                  Execution history
                </Link>
              </>
            )}
          </p>
          <SpareComparison />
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
                <span>0.1.0 in development</span>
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
