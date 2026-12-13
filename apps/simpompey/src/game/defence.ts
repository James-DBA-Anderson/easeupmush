import {
  STRIKE_TARGETS,
  WEIGHTS,
  type KitTake,
  type SortieBoard,
  type StrikeId,
  type StrikeWeight,
} from "./sortie";
import {
  COVERT_OPS,
  type CovertBoard,
  type CovertId,
  type CovertNeed,
  type KitLens,
  type KitMatch,
} from "./covert";
import { EMPTY_GROUNDS, type Grounds } from "./builder";
import { COURSES, type CourseId, type TrainingBoard } from "./training";

export type ShopId = "radio" | "goggles" | "fibre" | "memory";
export type Domain = "air" | "land" | "sea";
export type DroneKind = "rc" | "fps" | "fibre" | "memory";
export type NodeId = ShopId | `${Domain}-${DroneKind}`;

export type DroneWave = {
  air: number;
  land: number;
  sea: number;
  airRadio: number;
  landRadio: number;
  seaRadio: number;
  cover: number;
  jammed: boolean;
  radio: number;
  safe: number;
};

export type ScavengeResult = {
  got: number;
  morale: number;
  title: string;
  body: string;
  forced: boolean;
};

type Shop = {
  id: ShopId;
  name: string;
  blurb: string;
  cost: number;
  needs: ShopId[];
};

type Drone = {
  id: NodeId;
  domain: Domain;
  kind: DroneKind;
  name: string;
  blurb: string;
  unit: number;
  chips: number;
  jam: "radio" | "safe";
  needsShop: ShopId;
  needsKind: DroneKind | null;
};

const START_CHIPS = 18;
const ISLAND_CHIPS = 1840;
const WEIGHT: Record<DroneKind, number> = { rc: 0.9, fps: 2.1, fibre: 3.2, memory: 4.8 };
const JAMMED: Record<DroneKind, number> = { rc: 0.25, fps: 0.55, fibre: 3.2, memory: 4.8 };

export const SHOPS: Shop[] = [
  {
    id: "radio",
    name: "Radio bench",
    blurb: "Cheap birds on a stick. They jam it, you're flying blind.",
    cost: 180_000,
    needs: [],
  },
  {
    id: "goggles",
    name: "Operator goggles",
    blurb: "First person. Still radio. Still jam.",
    cost: 420_000,
    needs: ["radio"],
  },
  {
    id: "fibre",
    name: "Fibre drums",
    blurb: "Cable down the spool. No radio, no jam. Range of the reel.",
    cost: 880_000,
    needs: ["goggles"],
  },
  {
    id: "memory",
    name: "Memory shop",
    blurb: "They remember the run. Need chips off the island's gadgets.",
    cost: 1_450_000,
    needs: ["goggles"],
  },
];

const DRONES: Drone[] = [
  drone("air", "rc", "RC quad", "Remote stick. Cheap as chips, until they jam you.", 7_500, 0, "radio", "radio", null),
  drone("air", "fps", "FPS hawk", "Goggles on. Still a radio bird.", 22_000, 0, "radio", "goggles", "rc"),
  drone("air", "fibre", "Fibre kite", "Spool on the pier. Can't jam a cable.", 48_000, 0, "safe", "fibre", "fps"),
  drone("air", "memory", "Memory bird", "Flies the remembered run. Eats a board.", 95_000, 3, "safe", "memory", "fps"),
  drone("land", "rc", "RC crawler", "A toy off Commercial Road with a brick on it.", 6_500, 0, "radio", "radio", null),
  drone("land", "fps", "FPS rover", "First person down the cut.", 19_000, 0, "radio", "goggles", "rc"),
  drone("land", "fibre", "Fibre crawler", "Cable up the old lines. Slow, won't drop.", 42_000, 0, "safe", "fibre", "fps"),
  drone("land", "memory", "Memory rover", "Knows the road. Needs a scavenged chip.", 88_000, 3, "safe", "memory", "fps"),
  drone("sea", "rc", "RC skiff", "A dinghy with a stick. Harbour only if the air's clean.", 9_000, 0, "radio", "radio", null),
  drone("sea", "fps", "FPS boat", "Goggles on the water. They can still jam you.", 26_000, 0, "radio", "goggles", "rc"),
  drone("sea", "fibre", "Fibre buoy", "Cable off the Hard. Holds the mouth.", 54_000, 0, "safe", "fibre", "fps"),
  drone("sea", "memory", "Memory boat", "Remembers the channel. Costs boards.", 110_000, 4, "safe", "memory", "fps"),
];

function drone(
  domain: Domain,
  kind: DroneKind,
  name: string,
  blurb: string,
  unit: number,
  chips: number,
  jam: "radio" | "safe",
  needsShop: ShopId,
  needsKind: DroneKind | null,
): Drone {
  return {
    id: `${domain}-${kind}`,
    domain,
    kind,
    name,
    blurb,
    unit,
    chips,
    jam,
    needsShop,
    needsKind,
  };
}

const DOMAINS: Array<{ id: Domain; name: string }> = [
  { id: "air", name: "Air" },
  { id: "land", name: "Land" },
  { id: "sea", name: "Sea" },
];

function money(n: number) {
  if (n >= 1_000_000) return `£${(n / 1_000_000).toFixed(n % 1_000_000 ? 2 : 0)}m`.replace(".00", "");
  if (n >= 1000) return `£${Math.round(n / 1000)}k`;
  return `£${n}`;
}

export class DefenceTree {
  onChange: (() => void) | null = null;
  board: SortieBoard | null = null;
  ops: CovertBoard | null = null;
  training: TrainingBoard | null = null;
  roster: () => number = () => 0;
  day: () => number = () => 1;
  purse: () => number = () => 0;
  grounds: () => Grounds = () => EMPTY_GROUNDS;
  private unlocked = new Set<ShopId>();
  private fleet = new Map<NodeId, number>();
  chips = START_CHIPS;
  chipsLeft = ISLAND_CHIPS;
  private askedDay = 0;
  private root = document.getElementById("defence-tree");
  private offenceRoot = document.getElementById("offence-tree");
  private chipEl = document.getElementById("status-chips");
  private bound = false;

  reset() {
    this.unlocked.clear();
    this.fleet.clear();
    this.chips = START_CHIPS;
    this.chipsLeft = ISLAND_CHIPS;
    this.askedDay = 0;
    this.sync();
  }

  bind(handlers: {
    purse: () => number;
    spend: (n: number) => boolean;
    morale: () => number;
    day: () => number;
    scavenge: (result: ScavengeResult) => void;
    strike: (id: StrikeId, weight: StrikeWeight) => void;
    covert: (id: CovertId) => void;
    train: (id: CourseId) => void;
  }) {
    if (this.bound) return;
    this.bound = true;
    this.day = handlers.day;
    this.purse = handlers.purse;
    const onClick = (e: MouseEvent) => {
      const btn = (e.target as HTMLElement | null)?.closest("[data-def]") as HTMLElement | null;
      const act = btn?.dataset.def;
      const id = btn?.dataset.id as NodeId | undefined;
      if (!act) return;
      if (act === "unlock" && id) this.unlock(id as ShopId, handlers.purse, handlers.spend);
      if (act === "build" && id) this.build(id, handlers.purse, handlers.spend);
      if (act === "ask") this.ask(handlers.day(), handlers.morale(), handlers.scavenge);
      if (act === "take") this.take(handlers.day(), handlers.scavenge);
      if (act === "kit") {
        if (this.board) this.board.sendKit = !this.board.sendKit;
        this.sync();
      }
      if (act === "strike" && id) handlers.strike(id as StrikeId, (btn.dataset.weight as StrikeWeight) ?? "picket");
      if (act === "covert" && id) handlers.covert(id as CovertId);
      if (act === "train" && id) handlers.train(id as CourseId);
    };
    this.root?.addEventListener("click", onClick);
    this.offenceRoot?.addEventListener("click", onClick);
    this.sync();
  }

  fleetCount() {
    return [...this.fleet.values()].reduce((n, v) => n + v, 0);
  }

  matching(domain?: Domain, kinds?: DroneKind[]): KitMatch {
    let n = 0;
    let cover = 0;
    let safe = 0;
    for (const d of DRONES) {
      if (domain && d.domain !== domain) continue;
      if (kinds?.length && !kinds.includes(d.kind)) continue;
      const c = this.fleet.get(d.id) ?? 0;
      if (!c) continue;
      n += c;
      cover += c * WEIGHT[d.kind];
      if (d.jam === "safe") safe += c;
    }
    return { n, cover, safe };
  }

  kitLens(home: number): KitLens {
    return {
      shops: this.unlocked,
      matching: (domain, kinds) => this.matching(domain, kinds),
      home,
      signals: this.training?.signals() ?? 0,
    };
  }

  trainLens(home: number) {
    return {
      home,
      purse: this.purse(),
      grounds: this.grounds(),
      shops: this.unlocked,
      matching: (domain: Domain | undefined, kinds: DroneKind[] | undefined) => this.matching(domain, kinds),
    };
  }

  takeNeed(need: CovertNeed): KitTake {
    const taken = new Map<NodeId, number>();
    let count = 0;
    let cover = 0;
    if (!need.drones) return { taken, count, cover, share: 0 };
    const rank = [...DRONES].sort((a, b) => WEIGHT[b.kind] - WEIGHT[a.kind]);
    let left = need.drones;
    for (const d of rank) {
      if (!left) break;
      if (need.domain && d.domain !== need.domain) continue;
      if (need.kinds?.length && !need.kinds.includes(d.kind)) continue;
      const n = this.fleet.get(d.id) ?? 0;
      if (!n) continue;
      const k = Math.min(n, left);
      this.fleet.set(d.id, n - k);
      taken.set(d.id, k);
      count += k;
      cover += k * WEIGHT[d.kind];
      left -= k;
    }
    this.sync();
    this.onChange?.();
    return { taken, count, cover, share: 0 };
  }

  detach(share: number): KitTake {
    const taken = new Map<NodeId, number>();
    let count = 0;
    let cover = 0;
    if (share <= 0) return { taken, count, cover, share: 0 };
    for (const d of DRONES) {
      const n = this.fleet.get(d.id) ?? 0;
      if (!n) continue;
      const k = Math.min(n, Math.max(n >= 2 && share >= 0.18 ? 1 : 0, Math.round(n * share)));
      if (!k) continue;
      this.fleet.set(d.id, n - k);
      taken.set(d.id, k);
      count += k;
      cover += k * WEIGHT[d.kind];
    }
    this.sync();
    this.onChange?.();
    return { taken, count, cover, share };
  }

  attach(kit: KitTake, lostFrac: number, jamRadio: boolean) {
    let lost = 0;
    for (const d of DRONES) {
      const n = kit.taken.get(d.id) ?? 0;
      if (!n) continue;
      let frac = lostFrac;
      if (jamRadio && d.jam === "radio") frac = Math.min(0.85, lostFrac * 1.55);
      const drop = Math.min(n, Math.max(frac >= 0.28 ? 1 : 0, Math.round(n * frac)));
      lost += drop;
      const keep = n - drop;
      if (keep) this.fleet.set(d.id, (this.fleet.get(d.id) ?? 0) + keep);
    }
    this.sync();
    this.onChange?.();
    return lost;
  }

  wave(jammed: boolean): DroneWave {
    let air = 0;
    let land = 0;
    let sea = 0;
    let airRadio = 0;
    let landRadio = 0;
    let seaRadio = 0;
    let radio = 0;
    let safe = 0;
    let cover = 0;
    for (const d of DRONES) {
      const n = this.fleet.get(d.id) ?? 0;
      if (!n) continue;
      const w = (jammed ? JAMMED : WEIGHT)[d.kind];
      cover += n * w * (1 + (this.training?.drones() ?? 0));
      if (d.domain === "air") air += n;
      if (d.domain === "land") land += n;
      if (d.domain === "sea") sea += n;
      if (d.jam === "radio") {
        radio += n;
        if (d.domain === "air") airRadio += n;
        if (d.domain === "land") landRadio += n;
        if (d.domain === "sea") seaRadio += n;
      } else {
        safe += n;
      }
    }
    return { air, land, sea, airRadio, landRadio, seaRadio, cover, jammed, radio, safe };
  }

  attrition(frac: number) {
    for (const d of DRONES) {
      const n = this.fleet.get(d.id) ?? 0;
      if (!n) continue;
      const lost = Math.min(n, Math.max(n >= 3 ? 1 : 0, Math.round(n * frac)));
      if (lost) this.fleet.set(d.id, n - lost);
    }
    this.sync();
  }

  private shopOpen(id: ShopId) {
    return this.unlocked.has(id);
  }

  private count(id: NodeId) {
    return this.fleet.get(id) ?? 0;
  }

  private canBuild(d: Drone): string | null {
    if (!this.shopOpen(d.needsShop)) return `Need ${SHOPS.find((s) => s.id === d.needsShop)?.name ?? d.needsShop}`;
    if (d.needsKind) {
      const prior = `${d.domain}-${d.needsKind}` as NodeId;
      if (this.count(prior) < 1) return `Build a ${DRONES.find((x) => x.id === prior)?.name ?? "lower bird"} first`;
    }
    if (d.chips && this.chips < d.chips) return `Need ${d.chips} chips`;
    return null;
  }

  private unlock(id: ShopId, purse: () => number, spend: (n: number) => boolean) {
    const shop = SHOPS.find((s) => s.id === id);
    if (!shop || this.shopOpen(id)) return;
    if (shop.needs.some((n) => !this.shopOpen(n))) return;
    if (purse() < shop.cost) return;
    if (!spend(shop.cost)) return;
    this.unlocked.add(id);
    this.sync();
    this.onChange?.();
  }

  private build(id: NodeId, purse: () => number, spend: (n: number) => boolean) {
    const d = DRONES.find((x) => x.id === id);
    if (!d || this.canBuild(d)) return;
    if (purse() < d.unit) return;
    if (d.chips && this.chips < d.chips) return;
    if (!spend(d.unit)) return;
    this.chips -= d.chips;
    this.fleet.set(id, this.count(id) + 1);
    this.sync();
    this.onChange?.();
  }

  private ask(day: number, morale: number, done: (r: ScavengeResult) => void) {
    if (this.askedDay === day) {
      done({
        got: 0,
        morale: 0,
        forced: false,
        title: "Already been round",
        body: "We knocked today. Leave it till morning, mush.",
      });
      return;
    }
    this.askedDay = day;
    if (this.chipsLeft <= 0) {
      done({
        got: 0,
        morale: 0,
        forced: false,
        title: "Island's stripped",
        body: "That's the lot. Phones, boxes, the old routers — gone into the shop. Nothing left to lift.",
      });
      this.sync();
      return;
    }
    if (morale < 38) {
      done({
        got: 0,
        morale: -1,
        forced: false,
        title: "Nobody's handing a tablet in",
        body: "They're copping about it. Won't give up a phone for the fort, not today. Ask when they're less fed up, or take them.",
      });
      this.sync();
      this.onChange?.();
      return;
    }
    const want = morale >= 64 ? 14 + (day % 7) : 7 + (day % 5);
    const got = Math.min(this.chipsLeft, want);
    this.chipsLeft -= got;
    this.chips += got;
    const dip = morale >= 64 ? -1 : -2;
    done({
      got,
      morale: dip,
      forced: false,
      title: "Kits from the island",
      body:
        got === 1
          ? "One board came in. They're not chuffed about it."
          : `${got} boards came in. People don't want to lose the gadgets, but they'll give them up for the fort. Don't make a habit of asking every day.`,
    });
    this.sync();
    this.onChange?.();
  }

  private take(day: number, done: (r: ScavengeResult) => void) {
    this.askedDay = day;
    if (this.chipsLeft <= 0) {
      done({
        got: 0,
        morale: -1,
        forced: true,
        title: "Nothing left to take",
        body: "Cupboards are empty. Taking air just makes them cop.",
      });
      this.sync();
      this.onChange?.();
      return;
    }
    const got = Math.min(this.chipsLeft, 36 + (day % 9));
    this.chipsLeft -= got;
    this.chips += got;
    done({
      got,
      morale: -5,
      forced: true,
      title: "Gadgets taken",
      body: `We took ${got} boards off the island. Phones, boxes, the lot. They're copping in the front rooms. They'll give them up for defence if they have to — this was the have to.`,
    });
    this.sync();
    this.onChange?.();
  }

  sync() {
    if (this.chipEl) {
      this.chipEl.textContent = this.chips.toLocaleString("en-GB");
    }
    this.offenceRoot?.replaceChildren(this.sortiePane(), this.covertPane());
    if (!this.root) return;
    this.root.replaceChildren();
    this.root.append(
      this.trainingPane(),
      this.chipsPane(),
      this.shopPane(),
      ...DOMAINS.map((d) => this.domainPane(d.id, d.name)),
    );
  }

  private sortiePane() {
    const wrap = el("section", "tree__block");
    const h = el("h3", "tree__h");
    h.textContent = "Sortie";
    const lede = el("p", "tree__lede");
    const job = this.board?.job ?? null;
    lede.textContent = job
      ? `${WEIGHTS[job.weight].label} of ${job.sent.toLocaleString("en-GB")} out on ${job.target.name}. Back day ${job.due}. Fort's thinner till then.`
      : "Take it to them. Gosport over the water, Hayling east, the mainland up the cut. They'll be gone a few days. Raids usually cost us. Kit helps — and can go in the creek.";
    wrap.append(h, lede);
    if (!job) {
      const kitRow = el("div", "tree__acts");
      const kit = btn("kit", this.board?.sendKit ? "Kit going with them" : "Go light — no kit");
      if (this.board?.sendKit) kit.classList.add("is-on");
      kitRow.append(kit);
      wrap.append(kitRow);
    }
    const roster = this.roster();
    const day = this.day();
    const extra = this.ops?.away ?? 0;
    const busy = this.training?.away ?? 0;
    for (const target of STRIKE_TARGETS) {
      const node = el("article", "tree__node");
      if (job?.target.id === target.id) node.classList.add("is-on");
      else if (job) node.classList.add("is-locked");
      const head = el("div", "tree__node-head");
      const name = el("strong", "tree__name");
      name.textContent = target.name;
      const meta = el("span", "tree__meta");
      const foe = Math.round(target.foe + day * target.grow);
      meta.textContent = job?.target.id === target.id
        ? `Out · day ${job.due}`
        : `Militia ~${foe.toLocaleString("en-GB")} · ${target.jams ? "Jams" : target.defence > 0.5 ? "Dug in" : "Thin"}`;
      head.append(name, meta);
      const blurb = el("p", "tree__blurb");
      blurb.textContent = job?.target.id === target.id ? target.hold : target.blurb;
      node.append(head, blurb);
      if (!job) {
        const acts = el("div", "tree__acts");
        for (const weight of Object.keys(WEIGHTS) as StrikeWeight[]) {
          const plan = this.board?.plan(target.id, weight, roster, day, extra, this.ops?.wrecks(target.id) ?? 0, busy);
          const go = btn("strike", plan ? `${WEIGHTS[weight].label} · ${plan.sent.toLocaleString("en-GB")}` : WEIGHTS[weight].label);
          go.dataset.id = target.id;
          go.dataset.weight = weight;
          go.disabled = Boolean(plan?.blocked);
          if (plan?.blocked) go.title = plan.blocked;
          acts.append(go);
        }
        node.append(acts);
      }
      wrap.append(node);
    }
    return wrap;
  }

  private covertPane() {
    const wrap = el("section", "tree__block");
    const h = el("h3", "tree__h");
    h.textContent = "Covert";
    const lede = el("p", "tree__lede");
    const job = this.ops?.job ?? null;
    lede.textContent = job
      ? `${job.op.name} out on ${job.op.where}. Back day ${job.due}. Quiet lot — ${job.people} gone.`
      : "Quiet jobs. A chance to put a key building down. What you can send depends on the people still on the fort, and the kit you've built.";
    wrap.append(h, lede);
    const roster = this.roster();
    const home = Math.max(0, roster - (this.board?.away ?? 0) - (this.ops?.away ?? 0) - (this.training?.away ?? 0));
    const lens = this.kitLens(home);
    for (const op of COVERT_OPS) {
      const preview = this.ops?.preview(op.id, lens);
      const node = el("article", "tree__node");
      const spent = this.ops?.spent.has(op.id);
      const active = job?.op.id === op.id;
      if (active || spent) node.classList.add("is-on");
      if (preview?.blocked && !active) node.classList.add("is-locked");
      const head = el("div", "tree__node-head");
      const name = el("strong", "tree__name");
      name.textContent = op.name;
      const meta = el("span", "tree__meta");
      meta.textContent = spent
        ? "Down"
        : active
          ? `Out · day ${job?.due}`
          : `${op.target === "gosport" ? "Gosport" : op.target === "mainland" ? "Mainland" : "Hayling"} · ${Math.round((preview?.chance ?? op.chance) * 100)}%`;
      head.append(name, meta);
      const blurb = el("p", "tree__blurb");
      blurb.textContent = spent ? `${op.building} is gone.` : op.blurb;
      node.append(head, blurb);
      if (!job && !spent) {
        const go = btn("covert", preview?.blocked ?? `Send ${op.need.people}${op.need.drones ? " · kit" : ""}`);
        go.dataset.id = op.id;
        go.disabled = Boolean(preview?.blocked);
        if (preview?.blocked) go.title = preview.blocked;
        node.append(go);
      }
      wrap.append(node);
    }
    return wrap;
  }

  private trainingPane() {
    const wrap = el("section", "tree__block");
    const h = el("h3", "tree__h");
    h.textContent = "Training";
    const lede = el("p", "tree__lede");
    const job = this.training?.job ?? null;
    const quality = this.training?.quality() ?? 0;
    const grade = this.training?.grade() ?? "Raw";
    lede.textContent = job
      ? `${job.course.name} · ${job.people} on it. Back day ${job.due}. Fort's thinner till then.`
      : "Drill them. What you can run depends on the land still standing, and the shops you've opened. They'll be gone a few days. Come back harder — not more of them.";
    wrap.append(h, lede);
    const row = el("div", "tree__chips-row");
    const gradeEl = el("p", "tree__stat");
    gradeEl.innerHTML = `<span>Grade</span><strong>${grade}</strong>`;
    const scoreEl = el("p", "tree__stat");
    scoreEl.innerHTML = `<span>Quality</span><strong>${quality}</strong>`;
    row.append(gradeEl, scoreEl);
    wrap.append(row);
    const roster = this.roster();
    const home = Math.max(
      0,
      roster - (this.board?.away ?? 0) - (this.ops?.away ?? 0) - (this.training?.away ?? 0),
    );
    const lens = this.trainLens(home);
    for (const course of COURSES) {
      const preview = this.training?.preview(course.id, lens);
      const node = el("article", "tree__node");
      const level = this.training?.levels[course.id] ?? 0;
      const active = job?.course.id === course.id;
      if (active || level > 0) node.classList.add("is-on");
      if (preview?.blocked && !active) node.classList.add("is-locked");
      const head = el("div", "tree__node-head");
      const name = el("strong", "tree__name");
      name.textContent = course.name;
      const meta = el("span", "tree__meta");
      meta.textContent = active
        ? `Out · day ${job?.due}`
        : `${level}/${course.cap}`;
      head.append(name, meta);
      const blurb = el("p", "tree__blurb");
      blurb.textContent = active ? course.held : course.blurb;
      node.append(head, blurb);
      if (!job) {
        const go = btn(
          "train",
          preview?.blocked ?? `Send ${course.people} · ${course.days}d · ${money(course.cost)}`,
        );
        go.dataset.id = course.id;
        go.disabled = Boolean(preview?.blocked);
        if (preview?.blocked) go.title = preview.blocked;
        node.append(go);
      }
      wrap.append(node);
    }
    return wrap;
  }

  private chipsPane() {
    const wrap = el("div", "tree__chips");
    const row = el("div", "tree__chips-row");
    const stores = el("p", "tree__stat");
    stores.innerHTML = `<span>Stores</span><strong>${this.chips.toLocaleString("en-GB")}</strong>`;
    const left = el("p", "tree__stat");
    left.innerHTML = `<span>Left on island</span><strong>${this.chipsLeft.toLocaleString("en-GB")}</strong>`;
    const birds = el("p", "tree__stat");
    const fleet = [...this.fleet.values()].reduce((n, v) => n + v, 0);
    birds.innerHTML = `<span>Fleet</span><strong>${fleet.toLocaleString("en-GB")}</strong>`;
    row.append(stores, left, birds);
    const lede = el("p", "tree__lede");
    lede.textContent =
      "Memory birds eat boards. Finite kit on the island — phones, boxes, the old routers. People don't want to lose them. They'll give them up for the fort if they have to.";
    const acts = el("div", "tree__acts");
    const ask = btn("ask", "Ask for kits");
    const take = btn("take", "Take gadgets");
    take.classList.add("tree__take");
    acts.append(ask, take);
    wrap.append(row, lede, acts);
    return wrap;
  }

  private shopPane() {
    const wrap = el("section", "tree__block");
    const h = el("h3", "tree__h");
    h.textContent = "Workshop";
    wrap.append(h);
    for (const shop of SHOPS) {
      const node = el("article", "tree__node");
      const open = this.shopOpen(shop.id);
      const locked = shop.needs.some((n) => !this.shopOpen(n));
      if (open) node.classList.add("is-on");
      else if (locked) node.classList.add("is-locked");
      const head = el("div", "tree__node-head");
      const name = el("strong", "tree__name");
      name.textContent = shop.name;
      const meta = el("span", "tree__meta");
      meta.textContent = open ? "In" : money(shop.cost);
      head.append(name, meta);
      const blurb = el("p", "tree__blurb");
      blurb.textContent = shop.blurb;
      node.append(head, blurb);
      if (!open) {
        const go = btn("unlock", locked ? "Locked" : `Unlock ${money(shop.cost)}`);
        go.dataset.id = shop.id;
        go.disabled = locked;
        node.append(go);
      }
      wrap.append(node);
    }
    return wrap;
  }

  private domainPane(domain: Domain, title: string) {
    const wrap = el("section", "tree__block");
    const h = el("h3", "tree__h");
    h.textContent = title;
    wrap.append(h);
    for (const d of DRONES.filter((x) => x.domain === domain)) {
      const node = el("article", "tree__node");
      const reason = this.canBuild(d);
      const n = this.count(d.id);
      if (n) node.classList.add("is-on");
      if (reason) node.classList.add("is-locked");
      const head = el("div", "tree__node-head");
      const name = el("strong", "tree__name");
      name.textContent = d.name;
      const meta = el("span", "tree__meta");
      meta.textContent = n ? `×${n}` : d.jam === "radio" ? "Radio" : "Jam-proof";
      head.append(name, meta);
      const blurb = el("p", "tree__blurb");
      blurb.textContent = d.blurb;
      node.append(head, blurb);
      const go = btn("build", reason ?? `Build ${money(d.unit)}${d.chips ? ` · ${d.chips} chips` : ""}`);
      go.dataset.id = d.id;
      go.disabled = Boolean(reason);
      node.append(go);
      wrap.append(node);
    }
    return wrap;
  }
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string) {
  const node = document.createElement(tag);
  node.className = className;
  return node;
}

function btn(act: string, label: string) {
  const b = document.createElement("button");
  b.type = "button";
  b.dataset.def = act;
  b.textContent = label;
  return b;
}
