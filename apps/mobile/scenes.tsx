import React, { createContext, useContext, useRef, useState } from "react";
import {
  Box,
  Measure,
  Move,
  Overlay,
  Pic,
  Tap,
  useCount,
  type Frame,
  type Picture,
  type Timing,
} from "./motion";

/** Samples one full turn, so that a repeated movement ends where it began. */
const turn = (pose: (angle: number) => Frame, steps = 12) =>
  Array.from({ length: steps + 1 }, (_, i) =>
    pose((2 * Math.PI * (i % steps)) / steps),
  );
const rest: Frame[] = [{}, {}];

/* Screens and cards ------------------------------------------------------- */

const Wave = createContext({ born: 0, last: 0, count: 0 });
/** A deeper page enters from the right, a shallower one from the left. */
export function Page({
  id,
  depth,
  children,
}: {
  id?: string;
  depth: number;
  children: React.ReactNode;
}) {
  const seen = useRef({
    id,
    depth,
    side: 0,
    wave: { born: Date.now(), last: 0, count: 0 },
  });
  if (seen.current.id !== id)
    seen.current = {
      id,
      depth,
      side: Math.sign(depth - seen.current.depth),
      wave: { born: Date.now(), last: 0, count: 0 },
    };
  const { side, wave } = seen.current;
  return (
    <Wave.Provider value={wave}>
      <Move
        key={id}
        style={{ flex: 1, minHeight: 0 }}
        frames={[{ x: side * 44, opacity: 0 }, {}]}
        ms={side ? 340 : 240}
      >
        {children}
      </Move>
    </Wave.Provider>
  );
}
type Place = { id?: string; depth: number; y: number };
/** Where a page was scrolled to. A page opened on top of it leaves that as it was. */
export function usePlace(id: string | undefined, depth: number): Place {
  const trail = useRef<Place[]>([]);
  if (trail.current.at(-1)?.id !== id || !trail.current.length)
    trail.current = [
      // Tabs lie next to each other, one apart. A page on top is at least ten deeper.
      ...trail.current.filter((p) => p.depth <= depth - 10),
      trail.current.find((p) => p.id === id) ?? { id, depth, y: 0 },
    ];
  return trail.current.at(-1)!;
}
/** Cards of a new page follow each other; one added later springs into place. */
export function Arrive({ children }: { children: React.ReactNode }) {
  const wave = useContext(Wave);
  const [how] = useState((): Timing => {
    const now = Date.now();
    if (now - wave.last > 250) wave.count = 0;
    wave.last = now;
    const place = wave.count++;
    if (place > 7) return { frames: rest, ms: 1 };
    return now - wave.born < 700
      ? { frames: [{ y: 22, opacity: 0 }, {}], ms: 420, delay: 50 * place }
      : {
          frames: [{ sx: 0.88, sy: 0.88, opacity: 0 }, {}],
          ms: 460,
          delay: 50 * place,
          ease: "back",
        };
  });
  return <Move {...how}>{children}</Move>;
}
/** A mark that has just become true. */
export function Pop({ children }: { children: React.ReactNode }) {
  return (
    <Move
      frames={[{ sx: 0.6, sy: 0.6, opacity: 0 }, {}]}
      ms={420}
      ease="back"
      style={{ transformOrigin: "left" }}
    >
      {children}
    </Move>
  );
}
/** Runs along the top while a request is on its way. */
export function Scan({ on }: { on: boolean }) {
  return (
    <Measure style={{ height: 3, borderRadius: 2, overflow: "hidden" }}>
      {(width) =>
        on && (
          <Move
            frames={[{ x: -width * 0.35 }, { x: width }]}
            ms={950}
            times={60}
            ease="inOut"
            style={{
              width: width * 0.35,
              height: 3,
              borderRadius: 2,
              backgroundColor: "#FFD128",
            }}
          />
        )
      }
    </Measure>
  );
}

/* Numbers ----------------------------------------------------------------- */

/** Ten cells that light up to the score. The number itself is in the text. */
export function Severity({
  score,
  light,
}: {
  score?: number | null;
  light: boolean;
}) {
  if (score === undefined || score === null) return null;
  const color =
    score >= 9
      ? "#FF4D5E"
      : score >= 7
        ? "#FF8A3D"
        : score >= 4
          ? "#FFD128"
          : light
            ? "#00897B"
            : "#56E2C9";
  const lit = Math.max(1, Math.round(score));
  return (
    <Measure style={{ flexDirection: "row", gap: 4, height: 8 }}>
      {() =>
        Array.from({ length: 10 }, (_, i) => (
          <Box
            key={i}
            style={{
              flex: 1,
              height: 8,
              borderRadius: 3,
              backgroundColor: light ? "#D4DEEC" : "#253955",
            }}
          >
            {i < lit && (
              <Move
                frames={[
                  { sy: 0.2, opacity: 0 },
                  { sy: score >= 9 ? 2 : 1.4 },
                  {},
                ]}
                ms={360}
                delay={220 + i * 55}
                style={{ height: 8, borderRadius: 3, backgroundColor: color }}
              />
            )}
          </Box>
        ))
      }
    </Measure>
  );
}
/** Grows or shrinks from where it was. */
export function Bar({
  value,
  light,
  color,
}: {
  value: number;
  light: boolean;
  color: string;
}) {
  const from = useRef({ value: 0, before: 0 });
  if (from.current.value !== value)
    from.current = { value, before: from.current.value };
  return (
    <Box
      style={{
        height: 10,
        borderRadius: 5,
        overflow: "hidden",
        backgroundColor: light ? "#D4DEEC" : "#253955",
      }}
    >
      <Move
        run={value}
        frames={[{ sx: value ? from.current.before / value : 1 }, {}]}
        ms={800}
        style={{
          height: 10,
          borderRadius: 5,
          backgroundColor: color,
          width: `${value}%`,
          transformOrigin: "left",
        }}
      />
    </Box>
  );
}
export function Count({
  value,
  children,
}: {
  value: number;
  children: (shown: number) => React.ReactNode;
}) {
  return <>{children(useCount(value))}</>;
}

/* The characters of the welcome picture ------------------------------------ */

// Left, top, width and height of each cut-out in the 887 point wide picture.
const places = {
  laptop: [212, 629, 458, 417],
  happy: [212, 629, 458, 417],
  arm: [561, 683, 126, 162],
  "leg-left": [274, 983, 143, 131],
  "leg-right": [476, 984, 145, 178],
  cpu: [35, 659, 197, 209],
  ram: [16, 858, 253, 233],
  hdd: [629, 753, 243, 340],
  virus: [101, 409, 293, 245],
  virus2: [547, 471, 196, 174],
  hacker: [385, 413, 170, 170],
  puff: [398, 1085, 74, 58],
  floor: [0, 880, 887, 320],
} satisfies Record<Picture, number[]>;
const top = 390;

function Part({
  name,
  unit,
  pivot,
  ...timing
}: Timing & {
  name: Picture;
  unit: number;
  run?: unknown;
  /** The joint this part turns around, in the picture. */
  pivot?: [number, number];
}) {
  const [x, y, w, h] = places[name];
  return (
    <Move
      {...timing}
      through
      style={{
        position: "absolute",
        left: x * unit,
        top: (y - top) * unit,
        width: w * unit,
        height: h * unit,
        ...(pivot && {
          // Whole points: React Native reads "48.7px" as 7px.
          transformOrigin: `${Math.round((pivot[0] - x) * unit)}px ${Math.round((pivot[1] - y) * unit)}px`,
        }),
      }}
    >
      <Pic name={name} />
    </Move>
  );
}
const stride = 560;
/** The laptop with moving legs and arm, placed as in the picture. */
function Runner({
  unit,
  steps,
  run,
  happy = false,
  delay = 0,
}: {
  unit: number;
  steps: number;
  run?: unknown;
  happy?: boolean;
  delay?: number;
}) {
  const swing = (amount: number, turns = 1): Timing => ({
    frames: turn((a) => ({ rotate: amount * Math.sin(a * turns) }), 16),
    ms: happy ? 620 : stride,
    times: steps,
    ease: "linear",
    delay,
  });
  const jump = happy ? 46 : 11;
  return (
    <Move
      through
      run={run}
      frames={turn(
        (a) => ({
          y: -jump * unit * Math.abs(Math.sin(happy ? a / 2 : a)),
          rotate: (happy ? 3 : 2) * Math.sin(a),
        }),
        16,
      )}
      ms={happy ? 620 : stride}
      times={steps}
      ease="linear"
      delay={delay}
      style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0 }}
    >
      <Part
        name="arm"
        pivot={[590, 830]}
        {...{ unit, run }}
        {...swing(happy ? 22 : 13, 2)}
      />
      <Part
        name="leg-left"
        pivot={[392, 1030]}
        {...{ unit, run }}
        {...swing(happy ? 14 : 20)}
      />
      <Part
        name="leg-right"
        pivot={[508, 1025]}
        {...{ unit, run }}
        {...swing(happy ? -10 : -13)}
      />
      <Part name={happy ? "happy" : "laptop"} unit={unit} frames={rest} />
    </Move>
  );
}
/** The laptop alone, for empty and finished screens. Tapping it plays it again. */
export function Laptop({
  size,
  happy = false,
  steps = 5,
  run = 0,
}: {
  size: number;
  happy?: boolean;
  steps?: number;
  run?: number;
}) {
  const [taps, tap] = useState(0);
  const unit = size / 480;
  return (
    <Measure style={{ width: size, height: size * 1.13, alignSelf: "center" }}>
      {() => (
        <Tap
          onTap={() => tap(taps + 1)}
          style={{ width: size, height: size * 1.13 }}
        >
          {/* Wider than the laptop, so it must not cover the buttons around it. */}
          <Box
            through
            style={{
              position: "absolute",
              left: -210 * unit,
              top: (top - 625) * unit,
              width: 887 * unit,
              height: 780 * unit,
            }}
          >
            <Runner {...{ unit, steps, happy }} run={taps + run} />
          </Box>
        </Tap>
      )}
    </Measure>
  );
}

function Villain({
  name,
  unit,
  delay,
  drift,
  ms,
  times,
  run,
}: {
  name: "virus" | "virus2" | "hacker";
  unit: number;
  delay: number;
  drift: (angle: number) => Frame;
  ms: number;
  times: number;
  run: number;
}) {
  const [hits, hit] = useState(0);
  const [x, y, w, h] = places[name];
  const size = { width: w * unit, height: h * unit };
  const gone = { sx: 0.1, sy: 0.1, opacity: 0 };
  const above = { y: -160 * unit, opacity: 0 };
  return (
    <Move
      frames={[
        { y: -340 * unit, opacity: 0, rotate: -25 },
        { y: 22 * unit, rotate: 6 },
        {},
      ]}
      ms={620}
      delay={delay}
      style={{
        position: "absolute",
        left: x * unit,
        top: (y - top) * unit,
        ...size,
      }}
    >
      <Move
        frames={turn(drift, 16)}
        ease="linear"
        delay={delay + 620}
        {...{ ms, times, run }}
      >
        <Tap onTap={() => hit(hits + 1)} style={size}>
          <Move
            run={hits}
            ease="linear"
            ms={2600}
            style={size}
            frames={
              hits
                ? [
                    {},
                    { sx: 1.35, sy: 0.55, y: 30 * unit },
                    gone,
                    ...Array(12).fill(gone),
                    { ...above, sx: 0.1, sy: 0.1 },
                    above,
                    { y: 14 * unit },
                    {},
                  ]
                : rest
            }
          >
            <Pic name={name} />
          </Move>
          {hits > 0 && (
            <Move
              key={hits}
              through
              delay={170}
              ms={620}
              frames={[
                { sx: 0.4, sy: 0.4, opacity: 0 },
                { sx: 1.4, sy: 1.4 },
                { sx: 2.2, sy: 2.2, opacity: 0 },
              ]}
              style={{
                position: "absolute",
                left: (w / 2 - 50) * unit,
                top: (h / 2 - 40) * unit,
                width: 100 * unit,
                height: 78 * unit,
              }}
            >
              <Pic name="puff" />
            </Move>
          )}
        </Tap>
      </Move>
    </Move>
  );
}
// Data running along three of the lines on the floor, towards the viewer.
const lines = [
  [250, 118, 190, 118, 70, 200, -20, 200],
  [590, 72, 715, 72, 800, 120, 900, 120],
  [752, 180, 790, 235, 900, 283],
];
/** The welcome picture in motion. It runs for a while, and again after a tap. */
export function Chase() {
  const [run, again] = useState(0);
  const start = 1500;
  const enter = (delay: number): Timing => ({
    frames: [{ sx: 0.15, sy: 0.15, opacity: 0 }, { sx: 0.5, sy: 0.5 }, {}],
    ms: 760,
    delay,
    ease: "back",
  });
  const steps = 20;
  const length = steps * stride;
  return (
    <Measure style={{ width: "100%", aspectRatio: 887 / 800 }}>
      {(width) => {
        const unit = width / 887;
        const full = {
          position: "absolute",
          left: 0,
          top: 0,
          width,
          height: 800 * unit,
          // The point on the floor where everyone comes from.
          transformOrigin: "50% 62%",
        } as const;
        const friend = (
          name: "cpu" | "ram" | "hdd",
          delay: number,
          ms: number,
          tilt: number,
        ) => (
          <Move through {...enter(delay)} style={full}>
            <Part
              {...{ name, unit, run, ms }}
              delay={run ? 0 : start}
              times={Math.round(length / ms)}
              ease="linear"
              frames={turn((a) => ({
                y: -15 * unit * Math.abs(Math.sin(a)),
                rotate: tilt * Math.sin(a),
              }))}
            />
          </Move>
        );
        return (
          <>
            <Part
              name="floor"
              unit={unit}
              frames={[{ opacity: 0 }, {}]}
              ms={700}
            />
            {lines.map((points, i) => {
              const path = points.flatMap((v, k) =>
                k % 2 ? [] : [{ x: v * unit, y: points[k + 1] * unit }],
              );
              return (
                <Move
                  key={i}
                  through
                  run={run}
                  delay={700 + i * 430}
                  ms={1300}
                  times={8}
                  ease="linear"
                  frames={path.map((p, k) => ({
                    ...p,
                    opacity: k && k < path.length - 1 ? 1 : 0,
                  }))}
                  style={{
                    position: "absolute",
                    left: -9 * unit,
                    top: (880 - top - 4) * unit,
                    width: 18 * unit,
                    height: 9 * unit,
                    borderRadius: 9 * unit,
                    backgroundColor: "#8DF3FF",
                  }}
                />
              );
            })}
            {friend("cpu", 420, 500, 5)}
            {friend("ram", 560, 620, 4)}
            {friend("hdd", 640, 540, 4)}
            <Villain
              name="virus"
              delay={950}
              ms={2240}
              times={5}
              drift={(a) => ({
                x: 20 * unit * Math.sin(a),
                y: 26 * unit * (1 - Math.cos(a)) * 0.6,
                rotate: 7 * Math.sin(2 * a),
              })}
              {...{ unit, run }}
            />
            <Villain
              name="hacker"
              delay={1250}
              ms={1600}
              times={7}
              drift={(a) => ({ y: -10 * unit * Math.sin(a) })}
              {...{ unit, run }}
            />
            <Villain
              name="virus2"
              delay={1100}
              ms={1866}
              times={6}
              drift={(a) => ({
                x: -18 * unit * Math.sin(a),
                y: 30 * unit * (1 - Math.cos(a)) * 0.6,
                rotate: -9 * Math.sin(2 * a),
              })}
              {...{ unit, run }}
            />
            <Move through {...enter(250)} style={full}>
              <Runner {...{ unit, steps, run }} delay={run ? 0 : 900} />
              <Move
                through
                run={run}
                delay={start}
                ms={stride}
                times={steps}
                frames={[
                  { sx: 0.3, sy: 0.3, opacity: 0 },
                  { sx: 0.9, sy: 0.9, opacity: 0.9, x: -12 * unit },
                  { sx: 1.4, sy: 1.4, opacity: 0, x: -34 * unit },
                ]}
                style={{
                  position: "absolute",
                  left: 398 * unit,
                  top: (1085 - top) * unit,
                  width: 74 * unit,
                  height: 58 * unit,
                }}
              >
                <Pic name="puff" />
              </Move>
            </Move>
            <Tap
              onTap={() => again(run + 1)}
              style={{
                position: "absolute",
                left: 250 * unit,
                top: (640 - top) * unit,
                width: 340 * unit,
                height: 400 * unit,
              }}
            >
              <Box />
            </Tap>
          </>
        );
      }}
    </Measure>
  );
}

/* The plan ----------------------------------------------------------------- */

/**
 * One virus per environment. Fixing an environment squashes its virus.
 * Above twelve environments each one stands for an equal share of them.
 */
export function Swarm({
  fixed,
  all,
  color,
}: {
  fixed: number;
  all: number;
  color: string;
}) {
  const slots = Math.min(all, 12);
  const cleared = Math.floor((fixed / all) * slots);
  const before = useRef({ cleared, last: cleared });
  if (before.current.last !== cleared)
    before.current = { cleared: before.current.last, last: cleared };
  const was = before.current.cleared;
  const size = 32;
  const spot = { position: "absolute", left: 0, top: 0 } as const;
  const square = { width: size, height: size };
  return (
    <Measure style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
      {() =>
        Array.from({ length: slots }, (_, i) => {
          const done = i < cleared;
          const wait = Math.max(0, i - was) * 110;
          return (
            <Box key={i} style={square}>
              {done && (
                <Move
                  frames={[{ sx: 0, sy: 0, opacity: 0 }, {}]}
                  ms={420}
                  ease="back"
                  delay={i < was ? 40 * i : wait + 330}
                  style={{
                    ...square,
                    borderRadius: size / 2,
                    backgroundColor: color,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Box
                    style={{
                      width: 9,
                      height: 17,
                      marginTop: -5,
                      borderColor: "#04122B",
                      borderStyle: "solid",
                      borderWidth: 0,
                      borderRightWidth: 4,
                      borderBottomWidth: 4,
                      transform: "rotate(42deg)",
                    }}
                  />
                </Move>
              )}
              {done && i >= was && (
                <>
                  <Move
                    through
                    ease="linear"
                    ms={420}
                    delay={wait}
                    frames={[
                      {},
                      { sx: 1.5, sy: 0.4, y: 8 },
                      { sx: 0.2, sy: 0.2, opacity: 0, rotate: 90 },
                    ]}
                    style={{ ...spot, ...square }}
                  >
                    <Pic name="virus2" />
                  </Move>
                  <Move
                    through
                    ms={520}
                    delay={wait + 200}
                    frames={[
                      { sx: 0.4, sy: 0.4, opacity: 0 },
                      { sx: 1.1, sy: 1.1 },
                      { sx: 1.7, sy: 1.7, opacity: 0 },
                    ]}
                    style={{ ...spot, ...square }}
                  >
                    <Pic name="puff" />
                  </Move>
                </>
              )}
              {!done && (
                <Move
                  // The next one to go is the most restless.
                  frames={turn((a) => ({
                    rotate: (i === cleared ? 16 : 7) * Math.sin(a),
                    y: (i === cleared ? -5 : -2) * Math.abs(Math.sin(a)),
                  }))}
                  ms={620}
                  times={i === cleared ? 6 : 3}
                  delay={300 + i * 90}
                  ease="linear"
                  style={square}
                >
                  <Pic name="virus2" />
                </Move>
              )}
            </Box>
          );
        })
      }
    </Measure>
  );
}
const paper = ["#FFD128", "#56E2C9", "#FF6A55", "#9B7BFF", "#8DF3FF"];
/** A finished plan, over whatever is on the screen: then it fades by itself. */
export function Party() {
  return (
    <Overlay>
      <Move
        through
        ms={4600}
        ease="linear"
        frames={[
          { opacity: 0 },
          ...Array(14).fill({}),
          { opacity: 0.5 },
          { opacity: 0 },
        ]}
        style={{ flex: 1, backgroundColor: "rgba(1, 7, 42, 0.86)" }}
      >
        <Measure style={{ flex: 1, justifyContent: "center" }}>
          {(width) => (
            <>
              {Array.from({ length: 44 }, (_, i) => {
                // Spread without chance, so both apps draw the same.
                const across = ((i * 0.618) % 1) * width;
                return (
                  <Move
                    key={i}
                    through
                    ms={2300 + ((i * 37) % 9) * 170}
                    delay={200 + ((i * 53) % 13) * 80}
                    ease="linear"
                    frames={Array.from({ length: 13 }, (_, k) => ({
                      x: across + 22 * Math.sin(k + i),
                      y: -30 + k * 80,
                      rotate: k * (i % 2 ? 60 : -75),
                    }))}
                    style={{
                      position: "absolute",
                      left: 0,
                      top: 0,
                      width: i % 3 ? 8 : 11,
                      height: i % 3 ? 15 : 11,
                      borderRadius: i % 3 ? 2 : 6,
                      backgroundColor: paper[i % paper.length],
                    }}
                  />
                );
              })}
              <Box>
                {[-1, 1].map((side) => (
                  <Move
                    key={side}
                    through
                    ms={1700}
                    delay={350}
                    ease="inOut"
                    frames={[
                      { x: side * 90 },
                      { x: side * 80, sx: 1.2, sy: 0.8 },
                      { x: side * 130, y: -60, rotate: side * 60 },
                      { x: side * (width / 2 + 90), y: 10, rotate: side * 260 },
                    ]}
                    style={{
                      position: "absolute",
                      left: width / 2 - 40,
                      top: 170,
                      width: 80,
                      height: 71,
                    }}
                  >
                    <Pic name={side < 0 ? "virus" : "virus2"} />
                  </Move>
                ))}
                <Move frames={[{ sx: 0.3, sy: 0.3 }, {}]} ms={520} ease="back">
                  <Laptop size={240} happy steps={7} />
                </Move>
              </Box>
            </>
          )}
        </Measure>
      </Move>
    </Overlay>
  );
}
/** Stands beside an alert that has not been read. */
export function Lurker() {
  return (
    <Measure style={{ width: 40, height: 36 }}>
      {() => (
        <Move
          through
          frames={turn((a) => ({
            x: -7 * Math.abs(Math.sin(a)),
            rotate: 14 * Math.sin(a),
          }))}
          ms={520}
          times={4}
          delay={500}
          ease="linear"
          style={{ width: 40, height: 36 }}
        >
          <Pic name="virus2" />
        </Move>
      )}
    </Measure>
  );
}
