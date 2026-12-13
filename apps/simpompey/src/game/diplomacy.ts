import { HAYLING_RAID, NEAREST_FACTIONS, type Faction } from "./battle";
import type { StrikeId } from "./sortie";

export type NeighbourId = "gosport" | "mainland" | "hayling" | "island";
export type Stance = "wary" | "quiet" | "pact" | "tribute" | "war";
export type DiploAct = "talk" | "trade" | "war" | "tribute";

export type Neighbour = {
  id: NeighbourId;
  name: string;
  who: string;
  from: string;
  where: string;
  view: string;
  strike?: StrikeId;
  raids: boolean;
  tributeOk: boolean;
  talkCost: number;
  tradeCost: number;
  tributeCost: number;
  tradeGood: string;
  tradeMorale: number;
  tradeChips: number;
  pactPurse: number;
  blurb: string;
};

export type DiploPreview = {
  neighbour: Neighbour;
  act: DiploAct;
  cost: number;
  blocked: string | null;
  label: string;
};

export type DiploReport = {
  neighbour: Neighbour;
  act: DiploAct;
  ok: boolean;
  stance: Stance;
  cost: number;
  loot: number;
  morale: number;
  chips: number;
  rush: boolean;
  title: string;
  body: string;
  view: string;
};

type Relation = {
  stance: Stance;
  coolTalk: number;
  coolTrade: number;
  tributeUntil: number;
};

const STANCE_WORD: Record<Stance, string> = {
  wary: "Wary",
  quiet: "Quiet",
  pact: "Pact",
  tribute: "Tribute",
  war: "War",
};

export const NEIGHBOURS: Neighbour[] = [
  {
    id: "gosport",
    name: "Gosport",
    who: "Gosport lot",
    from: "Guildhall, west desk",
    where: "the harbour mouth",
    view: "hard",
    strike: "gosport",
    raids: true,
    tributeOk: true,
    talkCost: 22_000,
    tradeCost: 48_000,
    tributeCost: 140_000,
    tradeGood: "diesel",
    tradeMorale: 3,
    tradeChips: 0,
    pactPurse: 9_000,
    blurb: "Over the water. Dug in, they jam, and they want the harbour. Talk if you can. They'll still come if you don't.",
  },
  {
    id: "mainland",
    name: "Mainland",
    who: "Cosham cut",
    from: "Guildhall, north desk",
    where: "Portsbridge",
    view: "portsbridge",
    strike: "mainland",
    raids: true,
    tributeOk: true,
    talkCost: 28_000,
    tradeCost: 42_000,
    tributeCost: 165_000,
    tradeGood: "grain",
    tradeMorale: 4,
    tradeChips: 0,
    pactPurse: 11_000,
    blurb: "Biggest lot, houses and the old road. They eat. They'll sell grain if they're not trying to own the cut.",
  },
  {
    id: "hayling",
    name: "Hayling",
    who: "Hayling lot",
    from: "Guildhall, east desk",
    where: "Langstone Harbour",
    view: "langstone",
    strike: "hayling",
    raids: false,
    tributeOk: true,
    talkCost: 14_000,
    tradeCost: 24_000,
    tributeCost: 55_000,
    tradeGood: "fish",
    tradeMorale: 3,
    tradeChips: 0,
    pactPurse: 6_000,
    blurb: "East over Langstone. Thinner. Fish if they're talking, boats if you cop them off.",
  },
  {
    id: "island",
    name: "The Island",
    who: "Ryde lot",
    from: "Wightlink, The Hard",
    where: "the Solent",
    view: "spitbank",
    raids: false,
    tributeOk: false,
    talkCost: 18_000,
    tradeCost: 58_000,
    tributeCost: 0,
    tradeGood: "kit",
    tradeMorale: 2,
    tradeChips: 4,
    pactPurse: 8_000,
    blurb: "South over the Solent. They don't want the fort. Ferries, boards, a bit of kit — if Wightlink's still running.",
  },
];

function money(n: number) {
  if (n >= 1_000_000) return `£${(n / 1_000_000).toFixed(n % 1_000_000 ? 2 : 0)}m`.replace(".00", "");
  if (n >= 1000) return `£${Math.round(n / 1000)}k`;
  return `£${n}`;
}

function clamp(n: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, n));
}

function emptyRelation(id: NeighbourId): Relation {
  return {
    stance: id === "island" ? "quiet" : "wary",
    coolTalk: 0,
    coolTrade: 0,
    tributeUntil: 0,
  };
}

export function stanceWord(stance: Stance) {
  return STANCE_WORD[stance];
}

export function raidOf(id: NeighbourId): Faction | null {
  if (id === "gosport") return NEAREST_FACTIONS[0] ?? null;
  if (id === "mainland") return NEAREST_FACTIONS[1] ?? null;
  if (id === "hayling") return HAYLING_RAID;
  return null;
}

export function neighbourOfStrike(id: StrikeId): Neighbour | null {
  return NEIGHBOURS.find((n) => n.strike === id) ?? null;
}

function talkChance(n: Neighbour, stance: Stance, day: number, wrecks: number, morale: number) {
  let p = n.id === "island" ? 0.64 : 0.46;
  if (stance === "war") p -= 0.16;
  if (stance === "tribute") p += 0.1;
  p += Math.min(0.12, morale / 800);
  p += Math.min(0.14, wrecks * 0.05);
  p += ((day * 13 + n.name.length * 7) % 9) / 100;
  return clamp(p, 0.16, 0.84);
}

function roll(day: number, id: NeighbourId, salt: number) {
  return ((day * 19 + id.length * 31 + salt * 17) % 100) / 100;
}

export class DiplomacyBoard {
  onChange: (() => void) | null = null;
  wrecks: (id: StrikeId) => number = () => 0;
  day: () => number = () => 1;
  purse: () => number = () => 0;
  morale: () => number = () => 50;
  private rel = new Map<NeighbourId, Relation>();
  private root = document.getElementById("diplomacy-tree");
  private bound = false;

  constructor() {
    this.reset();
  }

  reset() {
    this.rel.clear();
    for (const n of NEIGHBOURS) this.rel.set(n.id, emptyRelation(n.id));
    this.sync();
  }

  bind(handlers: {
    purse: () => number;
    spend: (n: number) => boolean;
    morale: () => number;
    day: () => number;
    wrecks: (id: StrikeId) => number;
    act: (id: NeighbourId, act: DiploAct) => void;
  }) {
    if (this.bound) return;
    this.bound = true;
    this.day = handlers.day;
    this.purse = handlers.purse;
    this.morale = handlers.morale;
    this.wrecks = handlers.wrecks;
    this.root?.addEventListener("click", (e) => {
      const btn = (e.target as HTMLElement | null)?.closest("[data-dip]") as HTMLElement | null;
      const act = btn?.dataset.dip as DiploAct | undefined;
      const id = btn?.dataset.id as NeighbourId | undefined;
      if (!act || !id) return;
      handlers.act(id, act);
    });
    this.sync();
  }

  stanceOf(id: NeighbourId) {
    return this.rel.get(id)?.stance ?? emptyRelation(id).stance;
  }

  willRaid(id: NeighbourId, day: number) {
    const n = NEIGHBOURS.find((x) => x.id === id);
    const r = this.rel.get(id);
    if (!n || !r || !raidOf(id)) return false;
    if (r.stance === "pact") return false;
    if (r.stance === "quiet") return false;
    if (r.stance === "tribute" && day <= r.tributeUntil) return false;
    if (r.stance === "war") return true;
    return n.raids;
  }

  nextRaider(wave: number, day: number): Faction | null {
    const hostiles = NEIGHBOURS.filter((n) => this.willRaid(n.id, day));
    if (!hostiles.length) return null;
    return raidOf(hostiles[wave % hostiles.length].id);
  }

  atWar() {
    return NEIGHBOURS.filter((n) => this.stanceOf(n.id) === "war").length;
  }

  preview(id: NeighbourId, act: DiploAct): DiploPreview | null {
    const neighbour = NEIGHBOURS.find((n) => n.id === id);
    const r = this.rel.get(id);
    if (!neighbour || !r) return null;
    const day = this.day();
    const purse = this.purse();
    let cost = 0;
    if (act === "talk") cost = neighbour.talkCost;
    if (act === "trade") cost = this.tradeCost(neighbour, r.stance);
    if (act === "tribute") cost = neighbour.tributeCost;
    let blocked: string | null = null;
    let label = "";
    if (act === "talk") {
      label = `Talk · ${money(cost)}`;
      if (r.stance === "pact") blocked = "Already a pact";
      else if (day < r.coolTalk) blocked = `Wait till day ${r.coolTalk}`;
      else if (purse < cost) blocked = `Need ${money(cost)}`;
    } else if (act === "trade") {
      label = `Trade ${neighbour.tradeGood} · ${money(cost)}`;
      if (r.stance === "war") blocked = "No trade in war";
      else if (day < r.coolTrade) blocked = `Wait till day ${r.coolTrade}`;
      else if (purse < cost) blocked = `Need ${money(cost)}`;
    } else if (act === "war") {
      label = r.stance === "war" ? "At war" : "Declare war";
      if (r.stance === "war") blocked = "Already war";
    } else {
      label = `Tribute · ${money(cost)}`;
      if (!neighbour.tributeOk) blocked = "They don't take protection";
      else if (purse < cost) blocked = `Need ${money(cost)}`;
      else if (r.stance === "tribute" && day <= r.tributeUntil) label = `Keep paying · ${money(cost)}`;
    }
    return { neighbour, act, cost, blocked, label };
  }

  apply(id: NeighbourId, act: DiploAct, day: number): DiploReport | null {
    const n = NEIGHBOURS.find((x) => x.id === id);
    const r = this.rel.get(id);
    if (!n || !r) return null;
    if (act === "talk") {
      if (r.stance === "pact" || day < r.coolTalk) return null;
      return this.doTalk(n, r, day);
    }
    if (act === "trade") {
      if (r.stance === "war" || day < r.coolTrade) return null;
      return this.doTrade(n, r, day);
    }
    if (act === "war") {
      if (r.stance === "war") return null;
      return this.doWar(n, r, day);
    }
    if (!n.tributeOk) return null;
    return this.doTribute(n, r, day);
  }

  betray(id: StrikeId, day: number): DiploReport | null {
    const n = neighbourOfStrike(id);
    if (!n) return null;
    const r = this.rel.get(n.id);
    if (!r) return null;
    if (r.stance !== "pact" && r.stance !== "tribute") return null;
    r.stance = "war";
    r.tributeUntil = 0;
    r.coolTalk = day + 5;
    this.sync();
    this.onChange?.();
    return {
      neighbour: n,
      act: "war",
      ok: true,
      stance: "war",
      cost: 0,
      loot: 0,
      morale: -4,
      chips: 0,
      rush: true,
      title: `Pact with ${n.name} is dead`,
      body: `You sent a party at ${n.where} while you were still talking. That's war, mush. They'll come.`,
      view: n.view,
    };
  }

  onDay(day: number): DiploReport[] {
    const out: DiploReport[] = [];
    for (const n of NEIGHBOURS) {
      const r = this.rel.get(n.id);
      if (!r) continue;
      if (r.stance === "tribute" && day > r.tributeUntil) {
        r.stance = "wary";
        r.tributeUntil = 0;
        out.push({
          neighbour: n,
          act: "tribute",
          ok: false,
          stance: "wary",
          cost: 0,
          loot: 0,
          morale: -1,
          chips: 0,
          rush: true,
          title: `Tribute to ${n.name} lapsed`,
          body: `We stopped paying ${n.who}. They're wary again. They'll remember the gap.`,
          view: n.view,
        });
      }
    }
    if (out.length) {
      this.sync();
      this.onChange?.();
    }
    return out;
  }

  sync() {
    if (!this.root) return;
    this.root.replaceChildren();
    const wrap = el("section", "tree__block");
    const h = el("h3", "tree__h");
    h.textContent = "Neighbours";
    const lede = el("p", "tree__lede");
    const wars = this.atWar();
    lede.textContent = wars
      ? `${wars} lot${wars === 1 ? "" : "s"} at war. Talk if you can. Pay if you have to.`
      : "The lots round the water. Negotiate, trade, pay tribute, or declare war. A pact keeps them off the cut.";
    wrap.append(h, lede);
    const day = this.day();
    for (const n of NEIGHBOURS) {
      const r = this.rel.get(n.id) ?? emptyRelation(n.id);
      const node = el("article", "tree__node");
      if (r.stance === "pact") node.classList.add("is-on");
      if (r.stance === "war") node.classList.add("is-locked");
      const head = el("div", "tree__node-head");
      const name = el("strong", "tree__name");
      name.textContent = n.name;
      const meta = el("span", "tree__meta");
      meta.textContent =
        r.stance === "tribute" && day <= r.tributeUntil
          ? `Tribute · till ${r.tributeUntil}`
          : STANCE_WORD[r.stance];
      head.append(name, meta);
      const blurb = el("p", "tree__blurb");
      blurb.textContent = n.blurb;
      node.append(head, blurb);
      const acts = el("div", "tree__acts");
      for (const act of ["talk", "trade", "war", "tribute"] as DiploAct[]) {
        const preview = this.preview(n.id, act);
        const go = btn(act, preview?.blocked ?? preview?.label ?? act);
        go.dataset.id = n.id;
        go.disabled = Boolean(preview?.blocked);
        if (preview?.blocked) go.title = preview.blocked;
        if (act === "war" && r.stance === "war") go.classList.add("is-on");
        acts.append(go);
      }
      node.append(acts);
      wrap.append(node);
    }
    this.root.append(wrap);
  }

  private tradeCost(n: Neighbour, stance: Stance) {
    const cut = stance === "pact" ? 0.82 : 1;
    return Math.round(n.tradeCost * cut);
  }

  private doTalk(n: Neighbour, r: Relation, day: number): DiploReport {
    const wrecks = n.strike ? this.wrecks(n.strike) : 0;
    const chance = talkChance(n, r.stance, day, wrecks, this.morale());
    const ok = roll(day, n.id, 3) < chance;
    r.coolTalk = day + 4;
    let stance = r.stance;
    let morale = 0;
    let rush = false;
    if (ok) {
      stance = "pact";
      r.stance = "pact";
      r.tributeUntil = 0;
      morale = 2;
    } else if (r.stance === "wary" && roll(day, n.id, 9) < 0.22) {
      stance = "war";
      r.stance = "war";
      morale = -3;
      rush = true;
    }
    this.sync();
    this.onChange?.();
    return {
      neighbour: n,
      act: "talk",
      ok,
      stance,
      cost: n.talkCost,
      loot: 0,
      morale,
      chips: 0,
      rush,
      title: ok ? `Pact with ${n.name}` : `${n.name} said no`,
      body: ok
        ? `Talks at ${n.where} held. ${n.who} will sit down — for now. Trade's open. They'll stay off the cut if you don't send a party.`
        : r.stance === "war"
          ? `They walked out. ${n.who} are coming. Get the picket up.`
          : `They heard you out at ${n.where} and sent you home. Try again in a few days, or pay, or take it to them.`,
      view: n.view,
    };
  }

  private doTrade(n: Neighbour, r: Relation, day: number): DiploReport {
    const cost = this.tradeCost(n, r.stance);
    r.coolTrade = day + 3;
    this.sync();
    this.onChange?.();
    const chipBit = n.tradeChips ? ` ${n.tradeChips} boards in the crate.` : "";
    return {
      neighbour: n,
      act: "trade",
      ok: true,
      stance: r.stance,
      cost,
      loot: 0,
      morale: n.tradeMorale,
      chips: n.tradeChips,
      rush: false,
      title: `${n.tradeGood[0].toUpperCase()}${n.tradeGood.slice(1)} off ${n.name}`,
      body: `Shipment in from ${n.where}. ${n.tradeGood} for the island.${chipBit} People will eat. Don't expect a second crate till they've sailed.`,
      view: n.view,
    };
  }

  private doWar(n: Neighbour, r: Relation, day: number): DiploReport {
    const broke = r.stance === "pact" || r.stance === "tribute";
    r.stance = "war";
    r.tributeUntil = 0;
    r.coolTalk = day + 3;
    this.sync();
    this.onChange?.();
    return {
      neighbour: n,
      act: "war",
      ok: true,
      stance: "war",
      cost: 0,
      loot: 0,
      morale: broke ? -4 : -2,
      chips: 0,
      rush: Boolean(raidOf(n.id)),
      title: `War with ${n.name}`,
      body: broke
        ? `Pact's dead. You called it on ${n.who}. They'll come at ${n.where} if they can.`
        : `Word's gone to ${n.who}. No more talk, no more crates. ${raidOf(n.id) ? "Get the picket up." : "Wightlink's cut. No kit from Ryde."}`,
      view: n.view,
    };
  }

  private doTribute(n: Neighbour, r: Relation, day: number): DiploReport {
    r.stance = "tribute";
    r.tributeUntil = day + 8;
    this.sync();
    this.onChange?.();
    return {
      neighbour: n,
      act: "tribute",
      ok: true,
      stance: "tribute",
      cost: n.tributeCost,
      loot: 0,
      morale: -3,
      chips: 0,
      rush: false,
      title: `Tribute to ${n.name}`,
      body: `Paid ${n.who} to sit still till day ${r.tributeUntil}. People don't like sending coin over the water. They'll give it up for the fort if they have to.`,
      view: n.view,
    };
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
  b.dataset.dip = act;
  b.textContent = label;
  return b;
}
