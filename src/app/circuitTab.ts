// Stim circuits: the import dialog, the Circuit tab and the stepper.
//
// An imported circuit is shown one step at a time: each slider position
// runs the circuit up to that step in graphsim.Circuit (same seed, so the
// same shot) and shows the state it leaves. Steps don't go on the undo
// stack; editing the graph by hand leaves the stepper.

import { noiseBudget, total, type QubitNoise } from "../core/noiseChannels";
import { STIM_EXAMPLES, layerEnds, type ShotNoise, type SteppedCircuit, type StepNoise } from "../core/stimData";
import { openDialog } from "./dialogs";
import { channelChips, channelHeat, channelSummary, channelTable } from "./noiseChannelsView";
import type { Page } from "./page";
import { $, plural, tabOpen } from "./util";

export interface CircuitTab {
  /** Call before every redraw: leaves the stepper if the graph was edited. */
  check(): void;
  /** Call before every redraw: the noise-channel halos. */
  applyHeat(): void;
  render(): void;
  /** Open the import dialog, with this text or the last circuit's. */
  openDialog(text?: string): void;
  /** Read a circuit and replace the graph with its qubits, at the start. */
  load(text: string): Promise<void>;
  /** The qubits lost so far in the shot being stepped through, or null. */
  lostQubits(): number[] | null;
  /** Keys for the stepper; true if handled. */
  key(key: string): boolean;
}

export function setupCircuitTab({ session, view, show, refresh }: Page): CircuitTab {
  const stepper = $("#stepper");
  const slider = $<HTMLInputElement>("#step-slider");
  const stepLabel = $<HTMLOutputElement>("#step-label");
  const seedInput = $<HTMLInputElement>("#circuit-seed");
  const noiseBox = $<HTMLInputElement>("#circuit-noise");
  const stepBy = $<HTMLSelectElement>("#circuit-step-by");
  const stimInput = $<HTMLTextAreaElement>("#stim-input");
  const randomSeed = () => Math.floor(Math.random() * 2 ** 31);

  let circuit: SteppedCircuit | null = null;
  let circuitSource = "";
  let stepCount = 0;
  let seed = randomSeed();
  let measured: number[] = [];
  /** What noise did in the shot shown, up to its step; null without one. */
  let shotNoise: ShotNoise | null = null;
  /** Slider positions: step counts it can show. */
  let stops: number[] = [0];
  /** The slider is showing a step. The worker clears session.stepping when the graph is edited. */
  let shown = false;
  /** The step to show next, while the worker runs the last one (slider drags are coalesced). */
  let target: { count: number; mode: "show" | "import" } | null = null;
  let stepRunning = false;
  let playTimer: ReturnType<typeof setInterval> | undefined;

  /** The play button's Bootstrap icon and label: play, or pause while playing. */
  const setPlayIcon = (icon: "play" | "pause") => {
    const button = $("#step-play");
    button.querySelector("i")!.className = `bi bi-${icon}-fill`;
    button.setAttribute("aria-label", icon === "play" ? "Play" : "Pause");
  };
  const stopPlaying = () => {
    clearInterval(playTimer);
    playTimer = undefined;
    setPlayIcon("play");
  };
  const leaveStepper = (message?: string) => {
    stopPlaying();
    shown = false;
    stepper.hidden = true;
    if (shotNoise) {
      view.setNoise(null);
      view.render(view.selectedQubits);
    }
    if (message) show({ ok: true, message });
    renderCircuit();
  };
  const checkCircuit = () => {
    if (shown && !session.stepping) leaveStepper();
  };

  /** Results from..to as text, marking erased (?) and flipped (!) ones. */
  const outcomeText = (from: number, to: number) =>
    measured
      .slice(from, to)
      .map((b, k) => `${b}${shotNoise?.erased[from + k] ? "?" : shotNoise?.flipped[from + k] ? "!" : ""}`)
      .join("");
  /** One noise event in words, e.g. "Z on 3", "lost 2", "result flipped". */
  const describeNoise = (n: StepNoise) => {
    if (n.gate === "HERALDED_ERASE") return `lost ${n.qubits.join(" ")}`;
    if (!n.paulis) return "result flipped";
    const parts = n.qubits.flatMap((q, k) => (n.paulis[k] === "I" ? [] : [`${n.paulis[k]}${q}`]));
    return n.gate === "HERALDED_PAULI_CHANNEL_1" ? `herald${parts.length ? `, ${parts.join(" ")}` : ""}` : parts.join(" ") || "noise";
  };
  /** Measurement results as spans, erased ones grey and flipped ones amber. */
  const resultSpans = (from: number, to: number): HTMLElement[] =>
    measured.slice(from, to).map((b, k) => {
      const span = document.createElement("span");
      span.textContent = String(b);
      if (shotNoise?.erased[from + k]) {
        span.className = "result-erased";
        span.title = `Result ${from + k}: erased, a qubit was lost`;
      } else if (shotNoise?.flipped[from + k]) {
        span.className = "result-flipped";
        span.title = `Result ${from + k}: flipped by noise`;
      }
      return span;
    });

  /** The "Noise in this shot" paragraph: what the marks on the graph and the results mean. */
  const renderNoiseSummary = () => {
    const out = $("#circuit-noise-summary");
    const sn = shown ? shotNoise : null;
    const carrying = sn ? [...sn.frame].flatMap((p, q) => (p === "I" ? [] : [`${p}${q}`])) : [];
    const erased = sn?.erased.filter(Boolean).length ?? 0;
    const flipped = sn ? sn.flipped.filter((f, i) => f && !sn.erased[i]).length : 0;
    const lines: string[] = [];
    if (sn?.lost.length) lines.push(`Lost (dashed): ${sn.lost.join(", ")}`);
    if (carrying.length) lines.push(`Carrying Pauli noise (amber halo): ${carrying.join(" ")}`);
    if (erased) lines.push(`${plural(erased, "result")} erased (grey, ?)`);
    if (flipped) lines.push(`${plural(flipped, "result")} flipped by noise (amber, !)`);
    out.textContent = lines.length ? lines.join(". ") + "." : "No noise has fired up to this step.";
  };

  const computeStops = () => {
    if (!circuit) return (stops = [0]);
    stops = stepBy.value === "tick" ? layerEnds(circuit) : Array.from({ length: circuit.steps.length + 1 }, (_, i) => i);
    if (stops[stops.length - 1] !== circuit.steps.length) stops.push(circuit.steps.length);
    return stops;
  };
  /** The slider position showing `count` steps: the last stop at or before it. */
  const stopIndex = (count: number) => {
    let i = 0;
    while (i + 1 < stops.length && stops[i + 1] <= count) i++;
    return i;
  };

  /**
   * Show the state after `count` steps. The worker runs the circuit; if the
   * graph was edited since, it brings the circuit back as one undoable load.
   */
  const goToStep = (count: number, mode: "show" | "import" = "show") => {
    if (!circuit) return;
    target = { count: Math.max(0, Math.min(circuit.steps.length, count)), mode: target?.mode === "import" ? "import" : mode };
    if (!stepRunning) void runSteps();
  };
  const runSteps = async () => {
    stepRunning = true;
    while (target && circuit) {
      const { count, mode } = target;
      target = null;
      const c = circuit;
      const before = session.state.numNodes;
      const r = await session.circuitStep(circuitSource, noiseBox.checked, count, seed, mode);
      if (c !== circuit) continue; // Another circuit was imported meanwhile.
      if (!r.ok) {
        stopPlaying();
        show(r);
        continue;
      }
      stepCount = count;
      measured = r.measurements ?? [];
      shotNoise = r.shot ?? null;
      view.setNoise(shotNoise);
      shown = true;
      stepper.hidden = false;
      const step = c.steps[count - 1];
      // Select the qubits the last step (or the last layer, when stepping by layer) acted on.
      const i = stopIndex(count);
      const from = stops[i] === count && i > 0 ? stops[i - 1] : count - 1;
      const touched = new Set(c.steps.slice(Math.max(0, from), count).flatMap((s) => s.qubits));
      refresh([...touched].filter((q) => q < session.state.numNodes));
      if (mode === "import") {
        if (c.coords.some(Boolean)) view.fit();
        else view.runLayout("circle");
      } else if (session.state.numNodes !== before) view.fit();
      const total = c.steps.length;
      slider.max = String(stops.length - 1);
      slider.value = String(stopIndex(count));
      const outcome = step?.measurements ? ` → ${outcomeText(measured.length - step.measurements, measured.length)}` : "";
      const fired = shotNoise?.noise.filter((n) => n.step === count - 1).map(describeNoise) ?? [];
      const firedText = fired.length ? ` · ${fired.join(", ")}` : "";
      stepLabel.textContent = count === 0 ? `Start · 0 of ${total}` : `${count} of ${total} · ${step.text}${outcome}${firedText}`;
      stepLabel.title = stepLabel.textContent;
      show({
        ok: true,
        message:
          mode === "import"
            ? `Imported a Stim circuit: ${plural(c.numQubits, "qubit")}, ${plural(total, "step")}. Use the slider to step through it.`
            : count === 0
              ? "Circuit start: every qubit in |0>"
              : `Step ${count}: ${step.text}${outcome}${firedText}`,
      });
    }
    stepRunning = false;
  };
  const goToStop = (i: number) => goToStep(stops[Math.max(0, Math.min(stops.length - 1, i))]);
  const stepBy1 = (delta: number) => {
    const i = stopIndex(stepCount);
    // Between stops (after switching to layers), "back" goes to the stop we're on.
    goToStop(delta < 0 && stops[i] < stepCount ? i : i + delta);
  };

  const channelsShow = $<HTMLInputElement>("#circuit-channels-show");
  let budgetFor: { circuit: SteppedCircuit; budget: QubitNoise[] } | null = null;
  /** The circuit's per-qubit error budget, worked out once per circuit. */
  const circuitBudget = (c: SteppedCircuit) => {
    if (budgetFor?.circuit !== c) budgetFor = { circuit: c, budget: noiseBudget(c.numQubits, c.steps) };
    return budgetFor.budget;
  };
  const applyChannelHeat = () => view.setHeat(channelsShow.checked && circuit ? channelHeat(circuitBudget(circuit)) : null);
  channelsShow.addEventListener("change", () => refresh());

  const renderChannels = (c: SteppedCircuit) => {
    const block = $("#circuit-channels");
    const budget = circuitBudget(c);
    block.hidden = !budget.some((n) => total(n) > 0);
    if (block.hidden) return;
    $("#circuit-channels-summary").textContent = channelSummary(c.steps);
    $("#circuit-channels-table").replaceChildren(channelTable(budget, (q) => q < session.state.numNodes && refresh([q])));
  };

  const renderCircuit = () => {
    $("#circuit-empty").hidden = !!circuit;
    $("#circuit-body").hidden = !circuit;
    if (!circuit) return;
    const c = circuit;
    $<HTMLButtonElement>("#circuit-resume").disabled = !!shown;
    $("#circuit-noise-row").hidden = !c.hasNoise;
    seedInput.value = String(seed);
    const where = shown ? `Showing step ${stepCount} of ${c.steps.length}.` : "Not stepping: the graph was edited or the slider closed.";
    $("#circuit-summary").textContent = `${plural(c.numQubits, "qubit")}, ${plural(c.steps.length, "step")}, ${plural(c.ticks + 1, "layer")}, ${plural(c.numMeasurements, "measurement")}. ${where}`;
    const record = $("#circuit-record");
    if (measured.length) record.replaceChildren(...resultSpans(0, measured.length));
    else record.textContent = "None yet";
    renderNoiseSummary();
    if (!tabOpen("circuit")) return;
    // A window of steps around the current one, so long circuits stay quick.
    const WINDOW = 250;
    const from = Math.max(0, stepCount - WINDOW);
    const to = Math.min(c.steps.length, stepCount + WINDOW);
    const list = $("#circuit-steps");
    const firedAt = new Map<number, StepNoise[]>();
    for (const n of shotNoise?.noise ?? []) firedAt.set(n.step, [...(firedAt.get(n.step) ?? []), n]);
    let m = c.steps.slice(0, from).reduce((n, s) => n + s.measurements, 0);
    const rows: HTMLElement[] = [];
    for (let i = from; i < to; i++) {
      const s = c.steps[i];
      if (c.before[i]) {
        const note = document.createElement("div");
        note.className = "note";
        note.textContent = c.before[i];
        rows.push(note);
      }
      const row = document.createElement("div");
      row.className = `step ${i + 1 < stepCount ? "done" : i + 1 === stepCount ? "current" : "todo"}`;
      row.setAttribute("role", "button");
      row.tabIndex = -1;
      const num = row.appendChild(document.createElement("span"));
      num.className = "num";
      num.textContent = String(i + 1);
      row.append(s.text);
      if (s.noise) row.append(" ", channelChips(s.noise, s.qubits));
      if (s.measurements && m + s.measurements <= measured.length && shown) {
        const out = row.appendChild(document.createElement("span"));
        out.className = "outcome";
        out.append(" → ", ...resultSpans(m, m + s.measurements));
      }
      const fired = shown && i < stepCount ? (firedAt.get(i) ?? []) : [];
      if (fired.length) {
        const note = row.appendChild(document.createElement("span"));
        note.className = fired.some((n) => n.gate === "HERALDED_ERASE") ? "fired lost" : "fired";
        note.textContent = ` · ${fired.map(describeNoise).join(", ")}`;
      }
      m += s.measurements;
      row.title = `Show the state after step ${i + 1}`;
      row.addEventListener("click", () => goToStep(i + 1));
      rows.push(row);
    }
    if (to === c.steps.length && c.before[to]) {
      const note = document.createElement("div");
      note.className = "note";
      note.textContent = c.before[to];
      rows.push(note);
    }
    list.replaceChildren(...rows);
    renderChannels(c);
    list.querySelector(".current")?.scrollIntoView({ block: "nearest" });
  };

  /** Read a circuit and replace the graph with its qubits, at the start. */
  const importStim = async (text: string) => {
    let c: SteppedCircuit;
    try {
      c = await session.parseCircuit(text, noiseBox.checked);
    } catch (e) {
      return show({ ok: false, message: `Error: ${e instanceof Error ? e.message : String(e)}` });
    }
    stopPlaying();
    circuit = c;
    circuitSource = text;
    shown = false;
    const d = $<HTMLDialogElement>("#dialog-stim");
    if (d.open) d.close();
    computeStops();
    goToStep(0, "import");
  };

  /** Re-split the circuit (noise on or off) and show the same step again. */
  const rebuild = async () => {
    if (!circuit) return;
    try {
      circuit = await session.parseCircuit(circuitSource, noiseBox.checked);
    } catch (e) {
      return show({ ok: false, message: `Error: ${e instanceof Error ? e.message : String(e)}` });
    }
    computeStops();
    if (shown) goToStep(stepCount);
    else renderCircuit();
  };

  function openStim(text?: string) {
    if (text !== undefined) stimInput.value = text;
    else if (!stimInput.value && circuitSource) stimInput.value = circuitSource;
    openDialog("stim");
    stimInput.focus();
  }

  const stimExample = $<HTMLSelectElement>("#stim-example");
  for (const name of Object.keys(STIM_EXAMPLES)) stimExample.add(new Option(name, name));
  stimExample.addEventListener("change", () => {
    if (stimExample.value) stimInput.value = STIM_EXAMPLES[stimExample.value];
    stimExample.value = "";
  });
  $("#stim-load").addEventListener("click", () => {
    seed = randomSeed();
    void importStim(stimInput.value);
  });
  $<HTMLInputElement>("#stim-file").addEventListener("change", async (e) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    (e.target as HTMLInputElement).value = "";
    if (!f) return;
    if (f.size > 20 * 1024 * 1024) return show({ ok: false, message: "Error: file is larger than 20 MB" });
    stimInput.value = await f.text();
  });

  slider.addEventListener("input", () => goToStop(Number(slider.value)));
  $("#step-first").addEventListener("click", () => goToStep(0));
  $("#step-prev").addEventListener("click", () => stepBy1(-1));
  $("#step-next").addEventListener("click", () => stepBy1(1));
  $("#step-last").addEventListener("click", () => circuit && goToStep(circuit.steps.length));
  const togglePlay = () => {
    if (!circuit) return;
    if (playTimer !== undefined) return stopPlaying();
    if (stepCount >= circuit.steps.length) goToStep(0);
    setPlayIcon("pause");
    playTimer = setInterval(() => {
      if (!circuit || !shown || stepCount >= circuit.steps.length) return stopPlaying();
      stepBy1(1);
    }, 500);
  };
  $("#step-play").addEventListener("click", togglePlay);
  $("#step-close").addEventListener("click", () => leaveStepper("Stopped stepping. The graph stays at this step; you can edit it now."));
  $("#circuit-resume").addEventListener("click", () => goToStep(stepCount));
  $("#circuit-edit").addEventListener("click", () => openStim(circuitSource));
  stepBy.addEventListener("change", () => {
    computeStops();
    if (shown) goToStop(stopIndex(stepCount));
    else renderCircuit();
  });
  noiseBox.addEventListener("change", () => void rebuild());
  const setSeed = (value: number) => {
    seed = value;
    if (shown) goToStep(stepCount);
    else renderCircuit();
  };
  seedInput.addEventListener("change", () => {
    const v = Math.floor(Number(seedInput.value));
    if (Number.isFinite(v) && v >= 0) setSeed(v);
    else seedInput.value = String(seed);
  });
  $("#circuit-reseed").addEventListener("click", () => setSeed(randomSeed()));
  /** Keys for the stepper; true if handled. */
  const stepperKey = (key: string) => {
    if (!shown || !circuit) return false;
    if (key === "[") stepBy1(-1);
    else if (key === "]") stepBy1(1);
    else if (key === "home") goToStep(0);
    else if (key === "end") goToStep(circuit.steps.length);
    else if (key === " ") togglePlay();
    else return false;
    return true;
  };

  return {
    check: checkCircuit,
    applyHeat: applyChannelHeat,
    render: renderCircuit,
    openDialog: openStim,
    load: importStim,
    lostQubits: () => (shown && shotNoise?.lost.length ? shotNoise.lost : null),
    key: stepperKey,
  };
}
