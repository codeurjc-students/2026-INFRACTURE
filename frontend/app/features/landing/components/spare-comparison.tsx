import { RotateCcwIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { MachineStage, runStages } from "../machine-stage";
import { REQUESTS, spareScene } from "../spare-scene";
import { prefersReducedMotion } from "../use-reveal";

const BARS = Array.from({ length: REQUESTS }, (_, index) => index);

// The same fault in two systems, side by side and at the same time. It plays once when it is in view.
export default function SpareComparison() {
  const [play, setPlay] = useState(0);
  return (
    <figure className="spare" data-reveal>
      <Scene
        key={`one-${play}`}
        title="One catalog"
        spare={false}
        result={0}
        text="Nobody else can answer, so every visitor gets an error."
      />
      <Scene
        key={`two-${play}`}
        title="Two catalogs"
        spare
        result={18}
        text="Two fail before the load balancer notices. The rest go to the other catalog."
      />
      <figcaption>
        Example figures. Each bar is one request.
        <button type="button" onClick={() => setPlay(play + 1)}>
          <RotateCcwIcon className="ico" aria-hidden="true" />
          Play again
        </button>
      </figcaption>
    </figure>
  );
}

function Scene({
  title,
  spare,
  result,
  text,
}: Readonly<{ title: string; spare: boolean; result: number; text: string }>) {
  const sceneRef = useRef<HTMLElement>(null);
  const [answers, setAnswers] = useState<boolean[]>([]);

  useEffect(() => {
    const scene = sceneRef.current!;
    const still = prefersReducedMotion();
    const stage = new MachineStage(
      scene,
      scene.querySelector("svg")!,
      spareScene({
        spare,
        still,
        onAnswer: (answered) => setAnswers((current) => [...current, answered]),
      }),
      () => {},
      still,
    );
    const stop = still ? undefined : runStages([stage], "-25% 0px");
    return () => {
      stop?.();
      stage.destroy();
      setAnswers([]);
    };
  }, [spare]);

  return (
    <section ref={sceneRef} aria-label={title}>
      <h3>{title}</h3>
      <svg className="ill" viewBox="8 0 536 240" aria-hidden="true" />
      <div className="answers" aria-hidden="true">
        {BARS.map((index) => (
          <i key={index} data-answered={answers[index]} />
        ))}
      </div>
      <p className="spare-result">
        <span aria-hidden="true">
          <strong>{answers.filter(Boolean).length}</strong> of {REQUESTS}{" "}
          answered
        </span>
        <span className="sr-only">
          {result} of {REQUESTS} requests answered.
        </span>
      </p>
      <p>{text}</p>
    </section>
  );
}
