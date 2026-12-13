export type InboxKind = "emergency" | "planning" | "complaint" | "briefing";

export type Mail = {
  id: string;
  day: number;
  kind: InboxKind;
  from: string;
  title: string;
  body: string;
  view?: string;
  read: boolean;
};

type Template = Omit<Mail, "id" | "day" | "read"> & { minDay?: number };

const KIND_LABEL: Record<InboxKind, string> = {
  emergency: "Emergency",
  planning: "Planning",
  complaint: "Residents",
  briefing: "Briefing",
};

const TEMPLATES: Template[] = [
  {
    kind: "briefing",
    from: "Chief Exec, Guildhall",
    title: "Keys to the fort",
    body: "Morning, mayor. Fort Portsmouth is yours. Mainland's cut, fifty million in the purse, and the sea on three sides. Raise the wall. Get trade moving. Don't spend it on a fountain.",
    view: "guildhall",
  },
  {
    kind: "briefing",
    from: "Guildhall, west desk",
    title: "The lots round the water",
    body: "Gosport over the harbour, the mainland up the cut, Hayling east, the Island south. You can talk, you can trade, you can pay them to sit still, or you can call it war. A pact keeps them off the pontoon. Send a party while you're still talking and that's war, mush.",
    view: "hard",
    minDay: 2,
  },
  {
    kind: "briefing",
    from: "Militia, Dockyard",
    title: "Birds and crawlers",
    body: "Radio quads in a shed, cheap as you like. They jam that, we're blind. Goggles for first-person. Fibre if you can lift the drums. Memory birds are the goods — they need chips off the island's gadgets. People won't like handing phones in. They'll give them up for the fort if they have to.",
    view: "dockyard",
    minDay: 2,
  },
  {
    kind: "briefing",
    from: "Militia, Dockyard",
    title: "Take it to them",
    body: "That's Offence. We can hit Gosport over the water, Hayling east, or the mainland up the cut. Send a picket or a company. They'll be gone a few days, and you'll usually lose some. Kit going with them helps. It can go in the creek if it copps. Leave a garrison — someone has to hold the fort.",
    view: "hard",
    minDay: 3,
  },
  {
    kind: "briefing",
    from: "Militia, Dockyard",
    title: "Get them drilled",
    body: "Raw lot as they stand. Square-bashing on the old defence land. College for signals. Park for legs. St Mary's if you want them coming back. Harbour if they're going over the water. The nick for close-in. Stick school once the radio bench is in — goggles, fibre, memory after that. They'll be gone a few days. Come back harder.",
    view: "dockyard",
    minDay: 2,
  },
  {
    kind: "briefing",
    from: "Militia, Dockyard",
    title: "Quiet jobs",
    body: "Offence can put a key building down if the lot's right. A shore party on Hayling if you've got the people. A skiff or a crawler once the birds are in. Fibre into Clarence, a memory run on Haslar — those wait on the shop. Chance, not a promise. If they clock you, you lose the lot and the building stands.",
    view: "dockyard",
    minDay: 4,
  },
  {
    kind: "emergency",
    from: "Coastguard, Southsea",
    title: "Sea wall overtopping",
    body: "High tide is coming over the wall by the Castle. We want the Common closed till morning. Get people off the front, mush.",
    view: "castle",
    minDay: 2,
  },
  {
    kind: "planning",
    from: "Development Control",
    title: "22 storeys at The Hard",
    body: "Outline application beside the interchange. Navy, the Historic Dockyard and half of Old Portsmouth have already written in. This one's going to land on your desk either way.",
    view: "hard",
    minDay: 2,
  },
  {
    kind: "complaint",
    from: "Canoe Lake residents",
    title: "Mopeds after midnight",
    body: "They're copping about mopeds on St Helen's Parade again. Want a barrier and a word with the police. It's keeping the lake up.",
    view: "canoe-lake",
    minDay: 3,
  },
  {
    kind: "emergency",
    from: "Highways, Fratton",
    title: "Gas main on Fratton Road",
    body: "Two lanes in, buses stacked back to the station. SGN are on site. We need a diversion posted before the evening graft.",
    view: "fratton-park",
    minDay: 3,
  },
  {
    kind: "planning",
    from: "Portsmouth Football Club",
    title: "South Stand and shops",
    body: "They want a new South Stand. They're calling the shops on Goldsmith Avenue 'enabling development'. Fratton's already split.",
    view: "fratton-park",
    minDay: 4,
  },
  {
    kind: "briefing",
    from: "Environment Agency",
    title: "Southsea still on the 1-in-200",
    body: "The seafront defences are in the programme, but they're asking what we're doing this year. A still night now doesn't mean a still winter.",
    view: "common",
    minDay: 4,
  },
  {
    kind: "planning",
    from: "Licensing",
    title: "Hotel on Guildhall Walk",
    body: "Forty beds, late bar, and the Walk already does a trade after midnight. Licensing are nervous about the mix. Decision sits with you.",
    view: "guildhall",
    minDay: 5,
  },
  {
    kind: "emergency",
    from: "Wightlink, The Hard",
    title: "Three sailings cancelled",
    body: "The Hard's full of cars and people copping in the rain. We can hold them in the interchange for an hour, then it spills onto Queen Street.",
    view: "hard",
    minDay: 5,
  },
  {
    kind: "complaint",
    from: "Hilsea Lines",
    title: "Bikes on the path",
    body: "Motorbikes on the old lines again. Police haven't the numbers. Residents want a gate before someone goes in the creek.",
    minDay: 6,
  },
  {
    kind: "planning",
    from: "Commercial Road traders",
    title: "Cascades extra floors",
    body: "They want to reface the centre and add two floors. Traders dane tane are split — some want the lift, some say it'll kill the market.",
    view: "station",
    minDay: 6,
  },
  {
    kind: "emergency",
    from: "Royal Navy, Dockyard",
    title: "UXO on the harbour wall",
    body: "Unexploded ordnance by the Dockyard. There's a cordon. Keep the Hard clear till we say otherwise.",
    view: "dockyard",
    minDay: 7,
  },
  {
    kind: "complaint",
    from: "South Parade Pier tenants",
    title: "Decking gone again",
    body: "The boards have had it. They're asking who's paying — the city or the lease. Weekend trade starts Friday.",
    view: "south-parade",
    minDay: 7,
  },
  {
    kind: "briefing",
    from: "Finance",
    title: "Council tax is in",
    body: "Collection's landed. You can stretch the purse another quarter if you don't start a tower. Sweet as nut, so long as you don't go daft.",
    view: "guildhall",
    minDay: 8,
  },
  {
    kind: "planning",
    from: "Cathedral Quarter",
    title: "Visitor centre by the Close",
    body: "A glass box next to the Cathedral. Heritage are already copping. They want a view from you before it goes to committee.",
    view: "cathedral",
    minDay: 9,
  },
  {
    kind: "emergency",
    from: "Fire, Fratton",
    title: "Warehouse fire, Goldsmith Avenue",
    body: "Crews on a works unit behind the station. Smoke's blowing over Fratton. Close the avenue if it jumps.",
    view: "fratton-park",
    minDay: 10,
  },
];

function kindRank(kind: InboxKind) {
  if (kind === "emergency") return 0;
  if (kind === "planning") return 1;
  if (kind === "briefing") return 2;
  return 3;
}

export class MayorInbox {
  private mail: Mail[] = [];
  private used = new Set<string>();
  private selected: string | null = null;
  private seq = 0;
  private dialog = document.getElementById("inbox") as HTMLDialogElement | null;
  private listEl = document.getElementById("inbox-list");
  private detailEl = document.getElementById("inbox-detail");
  private emptyEl = document.getElementById("inbox-empty");
  private badgeEl = document.getElementById("inbox-badge");
  private btn = document.getElementById("inbox-toggle") as HTMLButtonElement | null;
  onGo: ((viewId: string) => void) | null = null;

  bind() {
    this.btn?.addEventListener("click", () => this.toggle());
    this.dialog?.querySelector("[data-close='inbox']")?.addEventListener("click", () => this.close());
    this.dialog?.addEventListener("click", (e) => {
      if (e.target === this.dialog) this.close();
    });
    this.listEl?.addEventListener("click", (e) => {
      const row = (e.target as HTMLElement | null)?.closest("[data-mail]") as HTMLElement | null;
      if (row?.dataset.mail) this.openMail(row.dataset.mail);
    });
    this.detailEl?.addEventListener("click", (e) => {
      const btn = (e.target as HTMLElement | null)?.closest("[data-inbox]") as HTMLElement | null;
      const act = btn?.dataset.inbox;
      if (!act) return;
      const mail = this.mail.find((m) => m.id === this.selected);
      if (!mail) return;
      if (act === "go" && mail.view) {
        this.onGo?.(mail.view);
        this.close();
        return;
      }
      if (act === "note") {
        const next = this.unread().find((m) => m.id !== mail.id);
        if (next) this.openMail(next.id);
        else this.sync();
      }
    });
    this.sync();
  }

  get open() {
    return Boolean(this.dialog?.open);
  }

  toggle() {
    if (this.open) this.close();
    else this.show();
  }

  show() {
    if (!this.dialog) return;
    if (!this.selected && this.unread()[0]) this.openMail(this.unread()[0].id);
    this.dialog.showModal();
    document.getElementById("inbox-title")?.focus();
    this.sync();
  }

  close() {
    this.dialog?.close();
    this.btn?.focus();
  }

  start() {
    this.mail = [];
    this.used.clear();
    this.selected = null;
    this.seq = 0;
    this.post(TEMPLATES[0], 1);
    this.sync();
  }

  pushNotice(mail: Omit<Mail, "id" | "read">) {
    this.seq += 1;
    this.mail.unshift({
      id: `mail-${this.seq}`,
      day: mail.day,
      kind: mail.kind,
      from: mail.from,
      title: mail.title,
      body: mail.body,
      view: mail.view,
      read: false,
    });
    this.sync();
  }

  onDay(day: number) {
    if (day <= 1) return;
    const fresh = TEMPLATES.filter((t, i) => i > 0 && !this.used.has(t.title) && day >= (t.minDay ?? 1));
    if (fresh.length === 0) return;
    const roll = ((day * 17) + this.seq * 13) % 10;
    if (day === 2 || roll < 4 || (roll < 6 && fresh.some((t) => t.kind === "emergency"))) {
      const emergencies = fresh.filter((t) => t.kind === "emergency");
      const pick =
        emergencies.length && roll < 3
          ? emergencies[day % emergencies.length]
          : fresh[day % fresh.length];
      this.post(pick, day);
      if (roll === 0 && fresh.length > 1) {
        const extra = fresh.find((t) => t.title !== pick.title);
        if (extra) this.post(extra, day);
      }
      this.sync();
    }
  }

  unreadCount() {
    return this.mail.reduce((n, m) => n + (m.read ? 0 : 1), 0);
  }

  private unread() {
    return this.sorted().filter((m) => !m.read);
  }

  private post(template: Template, day: number) {
    this.used.add(template.title);
    this.seq += 1;
    this.mail.unshift({
      id: `mail-${this.seq}`,
      day,
      kind: template.kind,
      from: template.from,
      title: template.title,
      body: template.body,
      view: template.view,
      read: false,
    });
  }

  private sorted() {
    return this.mail.slice().sort((a, b) => {
      if (a.read !== b.read) return a.read ? 1 : -1;
      const k = kindRank(a.kind) - kindRank(b.kind);
      if (k) return k;
      return b.day - a.day;
    });
  }

  private openMail(id: string) {
    const mail = this.mail.find((m) => m.id === id);
    if (!mail) return;
    mail.read = true;
    this.selected = id;
    this.sync();
  }

  private sync() {
    const unread = this.unreadCount();
    if (this.badgeEl) {
      this.badgeEl.hidden = unread === 0;
      this.badgeEl.textContent = unread > 9 ? "9+" : String(unread);
    }
    this.btn?.classList.toggle("has-mail", unread > 0);
    this.btn?.setAttribute("aria-label", unread ? `Inbox, ${unread} unread` : "Inbox");
    const items = this.sorted();
    if (this.emptyEl) this.emptyEl.hidden = items.length > 0;
    if (this.listEl) {
      this.listEl.replaceChildren(
        ...items.map((mail) => {
          const li = document.createElement("li");
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "inbox__row";
          btn.dataset.mail = mail.id;
          if (mail.id === this.selected) btn.setAttribute("aria-current", "true");
          if (!mail.read) btn.classList.add("is-unread");
          if (mail.id === this.selected) btn.classList.add("is-on");
          const kicker = document.createElement("span");
          kicker.className = `inbox__kind inbox__kind--${mail.kind}`;
          kicker.textContent = KIND_LABEL[mail.kind];
          const day = document.createElement("span");
          day.className = "inbox__day";
          day.textContent = `Day ${mail.day}`;
          const title = document.createElement("span");
          title.className = "inbox__row-title";
          title.textContent = mail.title;
          const head = document.createElement("span");
          head.className = "inbox__row-head";
          head.append(kicker, day);
          btn.append(head, title);
          li.append(btn);
          return li;
        }),
      );
    }
    const mail = this.mail.find((m) => m.id === this.selected) ?? null;
    if (!this.detailEl) return;
    if (!mail) {
      this.detailEl.hidden = true;
      this.detailEl.replaceChildren();
      return;
    }
    this.detailEl.hidden = false;
    this.detailEl.replaceChildren();
    const kind = document.createElement("p");
    kind.className = `inbox__kind inbox__kind--${mail.kind}`;
    kind.textContent = KIND_LABEL[mail.kind];
    const title = document.createElement("h3");
    title.className = "inbox__title";
    title.textContent = mail.title;
    const meta = document.createElement("p");
    meta.className = "inbox__meta";
    meta.textContent = `${mail.from} · Day ${mail.day}`;
    const body = document.createElement("p");
    body.className = "inbox__body";
    body.textContent = mail.body;
    const actions = document.createElement("div");
    actions.className = "inbox__actions";
    if (mail.view) {
      const go = document.createElement("button");
      go.type = "button";
      go.className = "hud__nav-btn is-on";
      go.dataset.inbox = "go";
      go.textContent = "Go there";
      actions.append(go);
    }
    const note = document.createElement("button");
    note.type = "button";
    note.className = "hud__nav-btn";
    note.dataset.inbox = "note";
    note.textContent = "Noted";
    actions.append(note);
    this.detailEl.append(kind, title, meta, body, actions);
  }
}
