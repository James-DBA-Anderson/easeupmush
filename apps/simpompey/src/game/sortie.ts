import { TOWN_VIEWS, type TownView } from "./views";
import type { NodeId } from "./defence";

export type StrikeId = "gosport" | "mainland" | "hayling";
export type StrikeWeight = "picket" | "company" | "push";
export type StrikeOutcome = "win" | "scar" | "break";

export type KitTake = {
  taken: Map<NodeId, number>;
  count: number;
  cover: number;
  share: number;
};

export type StrikeTarget = {
  id: StrikeId;
  name: string;
  where: string;
  from: string;
  view: TownView;
  water: boolean;
  jams: boolean;
  days: number;
  foe: number;
  grow: number;
  defence: number;
  loot: number;
  blurb: string;
  hold: string;
};

export type StrikeJob = {
  target: StrikeTarget;
  weight: StrikeWeight;
  sent: number;
  kit: KitTake;
  dayOut: number;
  due: number;
};

export type StrikePlan = {
  target: StrikeTarget;
  weight: StrikeWeight;
  sent: number;
  kitShare: number;
  foe: number;
  days: number;
  blocked: string | null;
};

export type StrikeReport = {
  target: StrikeTarget;
  outcome: StrikeOutcome;
  sent: number;
  lost: number;
  returned: number;
  kitSent: number;
  kitLost: number;
  kitFrac: number;
  loot: number;
  morale: number;
  title: string;
  body: string;
};

const GARRISON = 220;

export const WEIGHTS: Record<StrikeWeight, { share: number; kit: number; label: string; blurb: string }> = {
  picket: { share: 0.09, kit: 0.22, label: "Picket", blurb: "A thin party. Fast back." },
  company: { share: 0.2, kit: 0.5, label: "Company", blurb: "A proper lot, kit with them." },
  push: { share: 0.38, kit: 0.72, label: "Push", blurb: "Heavy. Leaves the fort thin." },
};

export const STRIKE_TARGETS: StrikeTarget[] = [
  {
    id: "gosport",
    name: "Gosport",
    where: "the harbour mouth",
    from: "Militia, The Hard",
    view: mustView("hard"),
    water: true,
    jams: true,
    days: 2,
    foe: 390,
    grow: 8,
    defence: 0.7,
    loot: 120_000,
    blurb: "Over the water. Dug in, and they jam the radio. Fibre and memory still talk.",
    hold: "Boats off the Hard. Don't send the lot — someone holds the pontoon.",
  },
  {
    id: "mainland",
    name: "Mainland",
    where: "the Cosham cut",
    from: "Militia, Hilsea Lines",
    view: mustView("portsbridge"),
    water: false,
    jams: false,
    days: 3,
    foe: 640,
    grow: 11,
    defence: 0.56,
    loot: 95_000,
    blurb: "Up Portsbridge. Biggest militia, houses and the old road. Slow to crack.",
    hold: "Three days on the mainland. Leave a garrison on the Lines.",
  },
  {
    id: "hayling",
    name: "Hayling",
    where: "Langstone Harbour",
    from: "Militia, Eastney",
    view: mustView("langstone"),
    water: true,
    jams: false,
    days: 2,
    foe: 190,
    grow: 4,
    defence: 0.24,
    loot: 48_000,
    blurb: "East over Langstone. Thinner than Gosport. Still a crossing, still a fight.",
    hold: "A short hop if the harbour's kind. They'll still take a few of ours.",
  },
];

function mustView(id: string): TownView {
  const view = TOWN_VIEWS.find((v) => v.id === id);
  if (!view) throw new Error(`Missing view ${id}`);
  return view;
}

function clamp(n: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, n));
}

export function foeOf(target: StrikeTarget, day: number, wrecks = 0) {
  return Math.max(48, Math.round(target.foe + day * target.grow - wrecks * 36));
}

export function planStrike(
  target: StrikeTarget,
  weight: StrikeWeight,
  roster: number,
  day: number,
  away: number,
  sendKit: boolean,
  wrecks = 0,
  busy = 0,
): StrikePlan {
  const spec = WEIGHTS[weight];
  const home = Math.max(0, roster - away - busy);
  const sent = Math.round(home * spec.share);
  const foe = foeOf(target, day, wrecks);
  let blocked: string | null = null;
  if (away > 0) blocked = "Already a party out";
  else if (sent < 36) blocked = "Not enough militia";
  else if (home - sent < GARRISON) blocked = `Need ${GARRISON} on the fort`;
  return {
    target,
    weight,
    sent,
    kitShare: sendKit ? spec.kit : 0,
    foe,
    days: target.days,
    blocked,
  };
}

export type StrikeGrade = {
  quality: number;
  fitness: number;
  boats: number;
  medic: number;
  drones: number;
};

export function resolveStrike(job: StrikeJob, day: number, wrecks = 0, grade?: StrikeGrade): StrikeReport {
  const { target, sent, kit } = job;
  const g = grade ?? { quality: 0, fitness: 0, boats: 0, medic: 0, drones: 0 };
  const foe = foeOf(target, day, wrecks);
  const kitCover = kit.cover * (1 + g.drones);
  const power =
    sent * (1 + g.quality / 140) + kitCover * 14 + (target.water ? g.boats * sent * 0.4 : 0);
  const foePower = foe * (1 + target.defence);
  const ratio = power / Math.max(1, foePower);
  const roll = ((day * 23 + sent * 11 + foe * 3 + kit.count * 5) % 100) / 100;
  let lossFrac = 0.07 + (1 - Math.min(1.65, ratio) / 1.65) * 0.4 + target.defence * 0.09;
  lossFrac -= Math.min(0.16, kitCover / 70);
  lossFrac -= g.fitness * 0.35;
  lossFrac -= g.medic * 0.4;
  lossFrac += (roll - 0.48) * 0.09;
  lossFrac = clamp(lossFrac, 0.05, 0.7);
  let kitFrac = kit.count
    ? 0.05 + (1 - Math.min(1.35, ratio)) * 0.3 + (lossFrac > 0.3 ? 0.12 : 0)
    : 0;
  if (target.jams) kitFrac += 0.1;
  kitFrac = kit.count ? clamp(kitFrac, 0.03, 0.72) : 0;
  const outcome: StrikeOutcome =
    ratio >= 1.12 && lossFrac < 0.22
      ? "win"
      : ratio < 0.6 || lossFrac > 0.45
        ? "break"
        : "scar";
  if (outcome === "break") {
    lossFrac = Math.max(lossFrac, 0.38);
    kitFrac = kit.count ? Math.max(kitFrac, 0.32) : 0;
  } else if (outcome === "win") {
    lossFrac = Math.min(lossFrac, 0.2);
    kitFrac = kit.count ? Math.min(kitFrac, 0.14) : 0;
  }
  const lost = Math.min(sent - 4, Math.max(Math.round(sent * 0.05), Math.round(sent * lossFrac)));
  const returned = Math.max(0, sent - lost);
  const kitLost = Math.min(kit.count, Math.round(kit.count * kitFrac));
  const loot =
    outcome === "win"
      ? target.loot + Math.round(sent * 28)
      : outcome === "scar"
        ? Math.round(target.loot * 0.18)
        : 0;
  const morale = outcome === "win" ? 3 : outcome === "scar" ? -1 : -5;
  return {
    target,
    outcome,
    sent,
    lost,
    returned,
    kitSent: kit.count,
    kitLost,
    kitFrac,
    loot,
    morale,
    title: titleFor(target, outcome),
    body: bodyFor(target, outcome, sent, lost, returned, kit.count, kitLost, loot),
  };
}

function titleFor(target: StrikeTarget, outcome: StrikeOutcome) {
  if (outcome === "win") return `Held the ground on ${target.name}`;
  if (outcome === "scar") return `Back from ${target.name}, chewed`;
  return `It copped on ${target.name}`;
}

function bodyFor(
  target: StrikeTarget,
  outcome: StrikeOutcome,
  sent: number,
  lost: number,
  returned: number,
  kitSent: number,
  kitLost: number,
  loot: number,
) {
  const men = `${lost.toLocaleString("en-GB")} of ${sent.toLocaleString("en-GB")} didn't come back. ${returned.toLocaleString("en-GB")} walking in.`;
  const kit =
    kitSent === 0
      ? "Went light. No birds to lose."
      : kitLost === 0
        ? `All ${kitSent} birds came home.`
        : kitLost === kitSent
          ? `Lost the lot of the kit. ${kitSent} birds gone.`
          : `Lost ${kitLost} of ${kitSent} birds.`;
  const purse = loot ? ` Lifted £${Math.round(loot / 1000)}k.` : "";
  if (outcome === "win") {
    return `We got in at ${target.where}. They're sitting down. ${men} ${kit}${purse} Don't get cocky — they know the way back.`;
  }
  if (outcome === "scar") {
    return `In and out at ${target.where}. Didn't crack it, didn't fold. ${men} ${kit}${purse} Raids usually cost us. This one did.`;
  }
  return `It went badly at ${target.where}, mush. ${men} ${kit} Send more next time, or don't send them at all.`;
}

export class SortieBoard {
  job: StrikeJob | null = null;
  sendKit = true;

  reset() {
    this.job = null;
    this.sendKit = true;
  }

  get away() {
    return this.job?.sent ?? 0;
  }

  home(roster: number) {
    return Math.max(0, roster - this.away);
  }

  plan(
    id: StrikeId,
    weight: StrikeWeight,
    roster: number,
    day: number,
    extraAway = 0,
    wrecks = 0,
    busyAway = 0,
  ): StrikePlan | null {
    const target = STRIKE_TARGETS.find((t) => t.id === id);
    if (!target) return null;
    return planStrike(target, weight, roster, day, this.away + extraAway, this.sendKit, wrecks, busyAway);
  }

  launch(plan: StrikePlan, kit: KitTake, day: number): StrikeJob | null {
    if (this.job || plan.blocked) return null;
    this.job = {
      target: plan.target,
      weight: plan.weight,
      sent: plan.sent,
      kit,
      dayOut: day,
      due: day + plan.days,
    };
    return this.job;
  }

  dueOn(day: number) {
    return this.job && day >= this.job.due ? this.job : null;
  }

  finish(day: number, wrecks = 0, grade?: StrikeGrade): StrikeReport | null {
    const job = this.job;
    if (!job) return null;
    const report = resolveStrike(job, day, wrecks, grade);
    this.job = null;
    return report;
  }
}
