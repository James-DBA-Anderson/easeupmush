import type { GroundKind, Grounds } from "./builder";
import type { Domain, DroneKind, ShopId } from "./defence";
import type { KitMatch } from "./covert";
import type { StrikeGrade } from "./sortie";

export type CourseId =
  | "drill"
  | "signals"
  | "park"
  | "medic"
  | "harbour"
  | "close"
  | "stick"
  | "goggles"
  | "spool"
  | "memory";

export type Course = {
  id: CourseId;
  name: string;
  people: number;
  days: number;
  cost: number;
  cap: number;
  gain: number;
  ground?: GroundKind;
  shop?: ShopId;
  drones?: { domain?: Domain; kinds?: DroneKind[]; n: number };
  blurb: string;
  held: string;
  locked: string;
};

export type TrainJob = {
  course: Course;
  people: number;
  dayOut: number;
  due: number;
};

export type TrainPreview = {
  course: Course;
  level: number;
  blocked: string | null;
};

export type TrainReport = {
  course: Course;
  level: number;
  people: number;
  quality: number;
  title: string;
  body: string;
};

export type TrainLens = {
  home: number;
  purse: number;
  grounds: Grounds;
  shops: Set<ShopId>;
  matching: (domain: Domain | undefined, kinds: DroneKind[] | undefined) => KitMatch;
};

const CAP = 3;

const SHOP_NAME: Record<ShopId, string> = {
  radio: "radio bench",
  goggles: "operator goggles",
  fibre: "fibre drums",
  memory: "memory shop",
};

const GROUND_NEED: Record<GroundKind, string> = {
  defence: "Need defence land",
  education: "Need a college or school",
  sports: "Need a pitch or park",
  health: "Need a hospital or clinic",
  harbour: "Need the harbour",
  police: "Need a nick",
};

const BIRD_NEED: Record<DroneKind, string> = {
  rc: "Need a radio bird on the pad",
  fps: "Need an fps bird on the pad",
  fibre: "Need a fibre bird on the pad",
  memory: "Need a memory bird on the pad",
};

export const COURSES: Course[] = [
  {
    id: "drill",
    name: "Square-bashing",
    people: 48,
    days: 2,
    cost: 12_000,
    cap: CAP,
    gain: 9,
    ground: "defence",
    blurb: "Marching on the old land. Makes a rabble look like a lot.",
    held: "On the square. Boots, dressing, a bit of shout.",
    locked: "Need defence land",
  },
  {
    id: "signals",
    name: "College set",
    people: 32,
    days: 3,
    cost: 18_000,
    cap: CAP,
    gain: 6,
    ground: "education",
    blurb: "Highbury and the old college. Radios, maps, a bit of brain.",
    held: "In the classrooms. They'll come back talking proper.",
    locked: "Need a college or school",
  },
  {
    id: "park",
    name: "On the park",
    people: 40,
    days: 2,
    cost: 8_000,
    cap: CAP,
    gain: 5,
    ground: "sports",
    blurb: "Fratton and the pitches. Legs, lungs, less falling over.",
    held: "Laps on the park. They'll hold a run.",
    locked: "Need a pitch or park",
  },
  {
    id: "medic",
    name: "Field hospital",
    people: 24,
    days: 3,
    cost: 22_000,
    cap: CAP,
    gain: 6,
    ground: "health",
    blurb: "St Mary's and the clinics. Bring more of them back.",
    held: "On the wards. Stretchers, tourniquets, keep them in.",
    locked: "Need a hospital or clinic",
  },
  {
    id: "harbour",
    name: "Harbour drill",
    people: 36,
    days: 2,
    cost: 16_000,
    cap: CAP,
    gain: 6,
    ground: "harbour",
    blurb: "Pontoons and the Hard. They learn the water.",
    held: "On the pontoon. Wet kit, wet boots, they stay aboard.",
    locked: "Need the harbour",
  },
  {
    id: "close",
    name: "Stick and cuffs",
    people: 28,
    days: 2,
    cost: 14_000,
    cap: CAP,
    gain: 5,
    ground: "police",
    blurb: "Close-in work. The nick still knows how.",
    held: "In the yard at the nick. Short range, no messing.",
    locked: "Need a nick",
  },
  {
    id: "stick",
    name: "Stick school",
    people: 20,
    days: 2,
    cost: 24_000,
    cap: CAP,
    gain: 5,
    shop: "radio",
    drones: { kinds: ["rc"], n: 1 },
    blurb: "Thumbs on the sticks. Cheap birds don't fly themselves.",
    held: "In the shed with the radio quads. Don't let them fly into the wall.",
    locked: "Need the radio bench",
  },
  {
    id: "goggles",
    name: "Goggle school",
    people: 16,
    days: 3,
    cost: 36_000,
    cap: CAP,
    gain: 6,
    shop: "goggles",
    drones: { kinds: ["fps"], n: 1 },
    blurb: "First person. Once you've sat in the goggles you don't go back.",
    held: "Goggles on. They'll fly it like they're in it.",
    locked: "Need operator goggles",
  },
  {
    id: "spool",
    name: "Spool school",
    people: 14,
    days: 3,
    cost: 48_000,
    cap: CAP,
    gain: 7,
    shop: "fibre",
    drones: { kinds: ["fibre"], n: 1 },
    blurb: "Fibre doesn't jam. Someone still has to pay the drum out.",
    held: "Paying the fibre. Don't snag it on a bike.",
    locked: "Need the fibre drums",
  },
  {
    id: "memory",
    name: "Memory school",
    people: 12,
    days: 4,
    cost: 60_000,
    cap: CAP,
    gain: 8,
    shop: "memory",
    drones: { kinds: ["memory"], n: 1 },
    blurb: "The birds that think. Takes chips, takes a brain to send them.",
    held: "In the memory shop. They program it, then they let it go.",
    locked: "Need the memory shop",
  },
];

function emptyLevels(): Record<CourseId, number> {
  return {
    drill: 0,
    signals: 0,
    park: 0,
    medic: 0,
    harbour: 0,
    close: 0,
    stick: 0,
    goggles: 0,
    spool: 0,
    memory: 0,
  };
}

export function gradeWord(quality: number) {
  if (quality >= 72) return "Old sweat";
  if (quality >= 54) return "Hard";
  if (quality >= 38) return "Sharp";
  if (quality >= 22) return "Drilled";
  if (quality >= 9) return "Fresh";
  return "Raw";
}

export function previewTrain(course: Course, level: number, lens: TrainLens, busy: boolean): TrainPreview {
  let blocked: string | null = null;
  if (busy) blocked = "Already a lot on a course";
  else if (level >= course.cap) blocked = "Drilled out";
  else if (course.ground && lens.grounds[course.ground] < 1) blocked = GROUND_NEED[course.ground];
  else if (course.shop && !lens.shops.has(course.shop)) blocked = `Need the ${SHOP_NAME[course.shop]}`;
  else if (course.drones) {
    const have = lens.matching(course.drones.domain, course.drones.kinds);
    const kind = course.drones.kinds?.[0];
    if (have.n < course.drones.n) blocked = kind ? BIRD_NEED[kind] : "Need a bird on the pad";
  }
  if (!blocked && lens.home < course.people) blocked = `Need ${course.people} on the fort`;
  if (!blocked && lens.purse < course.cost) blocked = `Need £${Math.round(course.cost / 1000)}k`;
  return { course, level, blocked };
}

export class TrainingBoard {
  job: TrainJob | null = null;
  levels: Record<CourseId, number> = emptyLevels();

  reset() {
    this.job = null;
    this.levels = emptyLevels();
  }

  get away() {
    return this.job?.people ?? 0;
  }

  quality() {
    let n = 0;
    for (const course of COURSES) n += this.levels[course.id] * course.gain;
    return Math.min(99, n);
  }

  grade() {
    return gradeWord(this.quality());
  }

  fitness() {
    return this.levels.park * 0.04 + this.levels.medic * 0.05;
  }

  signals() {
    return (
      this.levels.signals * 0.035 +
      this.levels.stick * 0.02 +
      this.levels.goggles * 0.02 +
      this.levels.spool * 0.025 +
      this.levels.memory * 0.03
    );
  }

  boats() {
    return this.levels.harbour * 0.07;
  }

  drones() {
    return this.levels.stick * 0.04 + this.levels.goggles * 0.05 + this.levels.spool * 0.06 + this.levels.memory * 0.08;
  }

  medic() {
    return this.levels.medic * 0.06;
  }

  close() {
    return this.levels.close * 0.04 + this.levels.drill * 0.03;
  }

  gradeForStrike(): StrikeGrade {
    return {
      quality: this.quality(),
      fitness: this.fitness(),
      boats: this.boats(),
      medic: this.medic(),
      drones: this.drones(),
    };
  }

  preview(id: CourseId, lens: TrainLens): TrainPreview | null {
    const course = COURSES.find((c) => c.id === id);
    if (!course) return null;
    return previewTrain(course, this.levels[id], lens, Boolean(this.job));
  }

  launch(id: CourseId, day: number): TrainJob | null {
    const course = COURSES.find((c) => c.id === id);
    if (!course || this.job || this.levels[id] >= course.cap) return null;
    this.job = {
      course,
      people: course.people,
      dayOut: day,
      due: day + course.days,
    };
    return this.job;
  }

  dueOn(day: number) {
    return this.job && day >= this.job.due ? this.job : null;
  }

  finish(day: number): TrainReport | null {
    const job = this.job;
    if (!job || day < job.due) return null;
    const id = job.course.id;
    this.levels[id] = Math.min(job.course.cap, this.levels[id] + 1);
    this.job = null;
    const level = this.levels[id];
    const quality = this.quality();
    return {
      course: job.course,
      level,
      people: job.people,
      quality,
      title: `${job.course.name} done`,
      body: `${job.people} back off ${job.course.name.toLowerCase()}. That's ${level} of ${job.course.cap}. Militia's ${gradeWord(quality).toLowerCase()} now. Next lot if you've still got the land.`,
    };
  }
}

export type { Grounds, StrikeGrade };
export { EMPTY_GROUNDS } from "./builder";
