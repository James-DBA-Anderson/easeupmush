import { STRIKE_TARGETS, type KitTake, type StrikeId } from "./sortie";
import type { Domain, DroneKind, ShopId } from "./defence";
import type { TownView } from "./views";

export type CovertId =
  | "gosport-walk"
  | "gosport-skiff"
  | "gosport-jam"
  | "gosport-fibre"
  | "gosport-memory"
  | "mainland-cut"
  | "mainland-station"
  | "mainland-qa"
  | "hayling-walk"
  | "hayling-fuel";

export type CovertNeed = {
  people: number;
  shop?: ShopId;
  domain?: Domain;
  kinds?: DroneKind[];
  drones: number;
};

export type CovertOp = {
  id: CovertId;
  name: string;
  target: StrikeId;
  where: string;
  building: string;
  lat: number;
  lon: number;
  days: number;
  need: CovertNeed;
  chance: number;
  blurb: string;
  locked: string;
  from: string;
  view: TownView;
};

export type CovertJob = {
  op: CovertOp;
  people: number;
  kit: KitTake;
  dayOut: number;
  due: number;
  chance: number;
};

export type CovertPreview = {
  op: CovertOp;
  chance: number;
  blocked: string | null;
};

export type CovertReport = {
  op: CovertOp;
  hit: boolean;
  wrecked: string[];
  people: number;
  lost: number;
  kitSent: number;
  kitLost: number;
  kitFrac: number;
  morale: number;
  title: string;
  body: string;
};

export type KitMatch = {
  n: number;
  cover: number;
  safe: number;
};

export type KitLens = {
  shops: Set<ShopId>;
  matching: (domain: Domain | undefined, kinds: DroneKind[] | undefined) => KitMatch;
  home: number;
  signals?: number;
};

const SHOP_NAME: Record<ShopId, string> = {
  radio: "Radio bench",
  goggles: "Operator goggles",
  fibre: "Fibre drums",
  memory: "Memory shop",
};

export const COVERT_OPS: CovertOp[] = [
  op(
    "gosport-walk",
    "Night on the pontoon",
    "gosport",
    "the ferry hard",
    "Gosport Ferry",
    50.7952,
    -1.1165,
    1,
    { people: 28, drones: 0 },
    0.3,
    "A quiet lot over the water. No birds. Thin chance, but it's open if you've got the people.",
    "Need 28 on the fort",
  ),
  op(
    "gosport-skiff",
    "Quiet skiff",
    "gosport",
    "the harbour mouth",
    "Gosport Harbour",
    50.795,
    -1.1172,
    1,
    { people: 22, domain: "sea", drones: 1 },
    0.42,
    "A dinghy in the dark. Needs a sea drone. Better than walking it.",
    "Need a sea drone",
  ),
  op(
    "gosport-jam",
    "Take the jam mast",
    "gosport",
    "Fort Blockhouse",
    "Fort Blockhouse",
    50.7908,
    -1.1162,
    2,
    { people: 22, shop: "radio", domain: "air", drones: 1 },
    0.34,
    "They jam from Blockhouse. An air bird can find the mast. Radio copps if they notice. Fibre and memory hold.",
    "Need radio bench and an air bird",
  ),
  op(
    "gosport-fibre",
    "Cable into Clarence",
    "gosport",
    "Royal Clarence Yard",
    "Royal Clarence Yard",
    50.7988,
    -1.124,
    2,
    { people: 32, shop: "fibre", kinds: ["fibre"], drones: 1 },
    0.56,
    "Spool over the wall. Can't jam a cable. Needs the fibre shop and a fibre drone.",
    "Need fibre drums and a fibre drone",
  ),
  op(
    "gosport-memory",
    "Memory run on Haslar",
    "gosport",
    "Haslar",
    "Haslar Hospital",
    50.7875,
    -1.1285,
    2,
    { people: 18, shop: "memory", kinds: ["memory"], drones: 1 },
    0.66,
    "The remembered path into Haslar. Needs a memory bird. Best chance we've got on Gosport.",
    "Need the memory shop and a memory bird",
  ),
  op(
    "mainland-cut",
    "Portsbridge depot",
    "mainland",
    "the Cosham cut",
    "Portsbridge depot",
    50.8405,
    -1.0782,
    2,
    { people: 36, domain: "land", drones: 1 },
    0.38,
    "A crawler up the old road. Their depot sits on the cut. Needs a land drone.",
    "Need a land drone",
  ),
  op(
    "mainland-station",
    "Cosham station",
    "mainland",
    "Cosham station",
    "Cosham railway station",
    50.8418,
    -1.0675,
    2,
    { people: 44, shop: "goggles", kinds: ["fps"], drones: 1 },
    0.48,
    "First person through the yard. Needs goggles and an FPS bird.",
    "Need operator goggles and an FPS bird",
  ),
  op(
    "mainland-qa",
    "QA stores",
    "mainland",
    "Queen Alexandra",
    "Queen Alexandra Hospital",
    50.8503,
    -1.0698,
    2,
    { people: 52, kinds: ["fibre", "memory"], drones: 1 },
    0.44,
    "Jam-proof only. Fibre or memory into the stores. They'll feel it.",
    "Need a fibre or memory drone",
  ),
  op(
    "hayling-walk",
    "Shore party",
    "hayling",
    "the Hayling shore",
    "Hayling shore works",
    50.7928,
    -1.021,
    1,
    { people: 24, drones: 0 },
    0.5,
    "East over Langstone on foot. They're thin. Open if you've got a quiet twenty-four.",
    "Need 24 on the fort",
  ),
  op(
    "hayling-fuel",
    "Fuel dump",
    "hayling",
    "Langstone landing",
    "Hayling fuel dump",
    50.804,
    -1.0208,
    1,
    { people: 20, domain: "land", drones: 1 },
    0.6,
    "A crawler onto the dump. Best of the cheap jobs. Needs a land drone.",
    "Need a land drone",
  ),
];

function op(
  id: CovertId,
  name: string,
  target: StrikeId,
  where: string,
  building: string,
  lat: number,
  lon: number,
  days: number,
  need: CovertNeed,
  chance: number,
  blurb: string,
  locked: string,
): CovertOp {
  const faction = STRIKE_TARGETS.find((t) => t.id === target);
  return {
    id,
    name,
    target,
    where,
    building,
    lat,
    lon,
    days,
    need,
    chance,
    blurb,
    locked,
    from: faction?.from ?? "Militia, Dockyard",
    view: faction?.view ?? STRIKE_TARGETS[0].view,
  };
}

function clamp(n: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, n));
}

export function covertChance(op: CovertOp, cover: number, jams: boolean, radioKit: boolean, signals = 0) {
  let n = op.chance + Math.min(0.18, cover * 0.035) + Math.min(0.16, signals);
  const faction = STRIKE_TARGETS.find((t) => t.id === op.target);
  if (faction) n -= faction.defence * 0.16;
  if (jams && radioKit) n -= 0.14;
  return clamp(n, 0.12, 0.8);
}

export function previewCovert(op: CovertOp, lens: KitLens): CovertPreview {
  let blocked: string | null = null;
  if (lens.home < op.need.people) blocked = `Need ${op.need.people} on the fort`;
  else if (op.need.shop && !lens.shops.has(op.need.shop)) blocked = `Need ${SHOP_NAME[op.need.shop]}`;
  else if (op.need.drones) {
    const have = lens.matching(op.need.domain, op.need.kinds);
    if (have.n < op.need.drones) blocked = op.locked;
  }
  const have = lens.matching(op.need.domain, op.need.kinds);
  const faction = STRIKE_TARGETS.find((t) => t.id === op.target);
  const radioKit = have.n > 0 && have.safe < 1;
  const chance = covertChance(op, have.cover, Boolean(faction?.jams), radioKit, lens.signals ?? 0);
  return { op, chance, blocked };
}

export class CovertBoard {
  job: CovertJob | null = null;
  spent = new Set<CovertId>();
  hits: Record<StrikeId, number> = { gosport: 0, mainland: 0, hayling: 0 };

  reset() {
    this.job = null;
    this.spent.clear();
    this.hits = { gosport: 0, mainland: 0, hayling: 0 };
  }

  get away() {
    return this.job?.people ?? 0;
  }

  wrecks(id: StrikeId) {
    return this.hits[id] ?? 0;
  }

  preview(id: CovertId, lens: KitLens): CovertPreview | null {
    const op = COVERT_OPS.find((o) => o.id === id);
    if (!op) return null;
    if (this.spent.has(id)) return { op, chance: 0, blocked: "Already down" };
    if (this.job) return { op, chance: 0, blocked: "Already a job out" };
    return previewCovert(op, lens);
  }

  launch(op: CovertOp, kit: KitTake, chance: number, day: number): CovertJob | null {
    if (this.job || this.spent.has(op.id)) return null;
    this.job = {
      op,
      people: op.need.people,
      kit,
      dayOut: day,
      due: day + op.days,
      chance,
    };
    return this.job;
  }

  dueOn(day: number) {
    return this.job && day >= this.job.due ? this.job : null;
  }

  roll(day: number) {
    const job = this.job;
    if (!job) return false;
    const n = ((day * 31 + job.people * 13 + job.kit.count * 7 + job.op.id.length * 11) % 100) / 100;
    return n < job.chance;
  }

  finish(day: number, wrecked: string[], hit: boolean): CovertReport | null {
    const job = this.job;
    if (!job) return null;
    const { op, kit, chance, people } = job;
    const lossFrac = hit ? 0.08 + (1 - chance) * 0.08 : 0.28 + (1 - chance) * 0.2;
    const lost = Math.min(people - 2, Math.max(hit ? 0 : 2, Math.round(people * lossFrac)));
    let kitFrac = kit.count ? (hit ? 0.06 : 0.34) : 0;
    const faction = STRIKE_TARGETS.find((t) => t.id === op.target);
    if (faction?.jams && kit.count) kitFrac += hit ? 0.06 : 0.12;
    kitFrac = kit.count ? clamp(kitFrac, 0, 0.7) : 0;
    const kitLost = Math.min(kit.count, Math.round(kit.count * kitFrac));
    if (hit) {
      this.spent.add(op.id);
      this.hits[op.target] += 1;
    }
    this.job = null;
    const names = wrecked.length ? wrecked : hit ? [op.building] : [];
    return {
      op,
      hit,
      wrecked: names,
      people,
      lost,
      kitSent: kit.count,
      kitLost,
      kitFrac,
      morale: hit ? 2 : -3,
      title: hit ? `${op.building} is down` : `Copped at ${op.where}`,
      body: hit
        ? `They didn't see us at ${op.where}. ${names.join(" · ")} is gone. ${lost ? `${lost} of ${people} didn't come back.` : `${people} walking in.`} ${
            kit.count
              ? kitLost
                ? `Lost ${kitLost} of ${kit.count} birds.`
                : `All ${kit.count} birds came home.`
              : "Went on foot."
          } They'll feel that.`
        : `They clocked us at ${op.where}. Nothing down. ${lost} of ${people} didn't come back. ${
            kit.count
              ? kitLost
                ? `Lost ${kitLost} of ${kit.count} birds.`
                : `Kit came home.`
              : "Went on foot."
          } Don't send the same lot tomorrow.`,
    };
  }
}
