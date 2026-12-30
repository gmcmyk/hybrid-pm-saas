/** The six steps of the in-app guide: words, pictures, and where each one happens. */
import type { CurrentUser } from "@hybrid-pm/shared";
import type { ReactNode } from "react";

export interface TourStep {
  stepNumber: 1 | 2 | 3 | 4 | 5 | 6;
  title: string;
  roleBadge: "Everyone" | "System Admin" | "Project Admin" | "Project Manager" | "PM & Product Owner" | "Developers & Team";
  plainEnglishSummary: string;
  /** What you do, in order. */
  bullets: [string, string, string];
  proTip: string;
  /** The live screen, or null while there is no project to show. */
  targetRoute: string | null;
  canOpen: (user: CurrentUser) => boolean;
  illustration: ReactNode;
}

/** `homeRoute` is where the current user starts. `projectId` is the project the guide points at. */
export function getTourSteps({ homeRoute, projectId }: { homeRoute: string; projectId: string | null }): TourStep[] {
  const inProject = (view: string) => (projectId === null ? null : `/projects/${projectId}/${view}`);
  const membership = (user: CurrentUser) => user.memberships.find((m) => m.projectId === projectId);
  const isMember = (user: CurrentUser) => membership(user) !== undefined;
  return [
    {
      stepNumber: 1,
      title: "Pick a role and see its view",
      roleBadge: "Everyone",
      plainEnglishSummary: "Each role sees the actions it can use and its own tasks. While the app is in development, you can try every role yourself.",
      bullets: [
        "Find Act as at the bottom of the sidebar.",
        "Pick a person. Each one is listed with their role.",
        "Watch the task count and the links change to fit, then ask for something on the home screen.",
      ],
      proTip: "The server checks permissions on every request. A hidden button is a convenience, not the lock on the door.",
      targetRoute: homeRoute,
      canOpen: () => true,
      illustration: <RolesPicture />,
    },
    {
      stepNumber: 2,
      title: "Create an organization and its projects",
      roleBadge: "System Admin",
      plainEnglishSummary: "A System Admin sets up each organization, adds projects to it, and names the first Project Admin. From then on, that person runs the project.",
      bullets: [
        "Create the organization.",
        "Add the person who will run the project, if they are new.",
        "Create the project and choose them as its Project Admin.",
      ],
      proTip: "Copy-on-Create: every project gets its own copy of the default roles, board and AI preset. Changing one project never touches another.",
      targetRoute: "/sysadmin",
      canOpen: (user) => user.isSystemAdmin,
      illustration: <CopyOnCreatePicture />,
    },
    {
      stepNumber: 3,
      title: "Build the team and choose the AI",
      roleBadge: "Project Admin",
      plainEnglishSummary: "The Project Admin decides who is on the project, what each role may do, and how much AI power to spend. No technical model names are involved.",
      bullets: [
        "Invite people by email and give each one a role.",
        "Block anyone who should lose access. You can activate them again later.",
        "Under AI models, pick Balanced, High Precision or Cost Optimized.",
      ],
      proTip: "Presets choose a tier, not a model. When a System Admin upgrades the model behind a tier, every project on it benefits at once.",
      targetRoute: inProject("settings"),
      canOpen: (user) => membership(user)?.isProjectAdmin ?? false,
      illustration: <TeamPicture />,
    },
    {
      stepNumber: 4,
      title: "Bring in the plan, your way",
      roleBadge: "Project Manager",
      plainEnglishSummary: "Upload a finished plan from Excel, or describe the project to the AI coach and let it draft one. Both routes lead to the same project plan.",
      bullets: [
        "For Excel, download the template, fill in its 5 tabs, and drop the file in.",
        "If rows have mistakes, ask for AI fixes and approve the ones you agree with.",
        "Starting from nothing? Chat with the coach, then commit the draft when the checklist is complete.",
      ],
      proTip: "Nothing is saved until the whole plan passes every check, so you never end up with half an import.",
      targetRoute: inProject("onboarding"),
      canOpen: (user) => {
        const member = membership(user);
        return member !== undefined && (member.isProjectAdmin || member.permissions.includes("plan:edit"));
      },
      illustration: <TwoWaysInPicture />,
    },
    {
      stepNumber: 5,
      title: "Spot trouble early and re-plan",
      roleBadge: "PM & Product Owner",
      plainEnglishSummary: "The timeline puts milestones, tasks and sprints on one line and warns you when work will overrun a deadline or a payment. AI can then propose a better grouping of the work.",
      bullets: [
        "Read the overrun banner first, then the red bars: any delay there delays the project.",
        "Select a bar or milestone to see what depends on it and which payments are at risk.",
        "On Release Train, ask AI for a new plan. Review it, then save or discard it.",
      ],
      proTip: "AI never calculates a date. It suggests groups and scores, and a tested scheduling engine works out every date and the critical path.",
      targetRoute: inProject("gantt"),
      canOpen: isMember,
      illustration: <TimelinePicture />,
    },
    {
      stepNumber: 6,
      title: "Start the day on what matters",
      roleBadge: "Developers & Team",
      plainEnglishSummary: "Today's Top Tasks ranks your work across every project, with whatever holds up a payment near the top. Ticking a task off is the only status report you need to give.",
      bullets: [
        "Open Today's Top Tasks and start at the top.",
        "Tick each task off when it is done.",
        "Ask for a briefing to get next steps and a standup draft.",
      ],
      proTip: "The board and the timeline share the same data. Finish a task and its warnings clear, while the bar on the Gantt counts it as done.",
      targetRoute: "/tasks/today",
      canOpen: isMember,
      illustration: <MyWorkPicture />,
    },
  ];
}

// ---------------------------------------------------------------------------
// Pictures. Red and yellow keep the meaning they have in the app.
// ---------------------------------------------------------------------------

function Picture({ label, children }: { label: string; children: ReactNode }) {
  return (
    <svg viewBox="0 0 440 340" role="img" aria-label={label} className="block h-auto w-full bg-paper text-[14px]">
      {children}
    </svg>
  );
}

function T({ x, y, children, bold = false, middle = false, className = "fill-ink" }: {
  x: number; y: number; children: ReactNode; bold?: boolean; middle?: boolean; className?: string;
}) {
  return <text x={x} y={y} textAnchor={middle ? "middle" : "start"} className={`${className} ${bold ? "font-semibold" : ""}`}>{children}</text>;
}

const Sheet = ({ x, y, w, h }: { x: number; y: number; w: number; h: number }) => <rect x={x} y={y} width={w} height={h} className="fill-sheet stroke-line" />;

/** A line that ends in an arrowhead pointing right or down. */
function Arrow({ from: [x1, y1], to: [x2, y2] }: { from: [number, number]; to: [number, number] }) {
  const head = x2 > x1 ? `M${x2 - 8} ${y2 - 6}L${x2} ${y2}L${x2 - 8} ${y2 + 6}` : `M${x2 - 6} ${y2 - 8}L${x2} ${y2}L${x2 + 6} ${y2 - 8}`;
  return <path d={`M${x1} ${y1}L${x2} ${y2}${head}`} fill="none" strokeWidth={2.5} className="stroke-ink" />;
}

function Person({ x, y, className = "fill-rail" }: { x: number; y: number; className?: string }) {
  return <g className={className}><circle cx={x} cy={y - 7} r={6} /><path d={`M${x - 10} ${y + 11}a10 10 0 0 1 20 0z`} /></g>;
}

function RolesPicture() {
  const views = [["System Admin", "Organizations"], ["Project Admin", "Timeline and settings"], ["Product Owner", "Release trains"], ["Developer", "Today's tasks"]] as const;
  return (
    <Picture label="The role switcher in the sidebar. Each role has a view made for it.">
      <rect x={20} y={20} width={400} height={36} className="fill-plate" />
      <T x={32} y={43} bold className="fill-plate-ink">Act as</T>
      <rect x={88} y={25} width={84} height={26} rx={3} className="fill-ink" />
      <T x={130} y={43} bold middle className="fill-on-ink">Developer</T>
      <rect x={284} y={25} width={126} height={26} rx={3} className="fill-sheet stroke-ink" />
      <T x={294} y={43}>Tomás Rivera</T>
      <path d="M392 35l5 6l5-6" fill="none" strokeWidth={2} className="stroke-ink" />
      <Arrow from={[220, 62]} to={[220, 92]} />
      {views.map(([role, view], i) => {
        const active = role === "Developer";
        const y = 104 + i * 54;
        return (
          <g key={role}>
            <rect x={20} y={y} width={400} height={44} className={active ? "fill-ink" : "fill-sheet stroke-line"} />
            <Person x={44} y={y + 21} className={active ? "fill-plate" : "fill-rail"} />
            <T x={68} y={y + 27} bold className={active ? "fill-on-ink" : "fill-ink"}>{role}</T>
            <T x={210} y={y + 27} className={active ? "fill-on-ink" : "fill-ink-soft"}>{view}</T>
          </g>
        );
      })}
    </Picture>
  );
}

function CopyOnCreatePicture() {
  const parts = ["Roles", "Board", "AI preset"];
  const stack = (x: number, y: number) => parts.map((part, i) => (
    <g key={part}>
      <rect x={x} y={y + i * 30} width={112} height={24} className="fill-rail-pale" />
      <T x={x + 56} y={y + 17 + i * 30} middle>{part}</T>
    </g>
  ));
  return (
    <Picture label="Global templates are copied into each new project. A change in project A stays in project A.">
      <Sheet x={20} y={92} w={136} h={142} />
      <T x={88} y={118} bold middle>Global templates</T>
      {stack(32, 130)}
      <Arrow from={[164, 140]} to={[258, 94]} />
      <Arrow from={[164, 190]} to={[258, 240]} />
      <T x={196} y={98} bold middle>copy</T>
      <T x={196} y={244} bold middle>copy</T>
      <Sheet x={268} y={18} w={152} h={142} />
      <T x={280} y={43} bold>Project A</T>
      {stack(280, 56)}
      <rect x={280} y={86} width={112} height={24} className="fill-clear" />
      <T x={336} y={103} bold middle className="fill-on-ink">Own board</T>
      <Sheet x={268} y={180} w={152} h={142} />
      <T x={280} y={205} bold>Project B</T>
      {stack(280, 218)}
      <T x={20} y={266}>A changes its board.</T>
      <T x={20} y={286}>B and the templates</T>
      <T x={20} y={306}>stay as they were.</T>
    </Picture>
  );
}

function TeamPicture() {
  const people = [["Priya", "Product Owner", "Active"], ["Tomás", "Developer", "Active"], ["Alex", "Developer", "Blocked"]] as const;
  const presets = [["Balanced", 2], ["High Precision", 3], ["Cost Optimized", 1]] as const;
  return (
    <Picture label="A team list with active and blocked members, above three AI presets: Balanced, High Precision and Cost Optimized.">
      <T x={20} y={32} bold>Team</T>
      <rect x={344} y={14} width={76} height={26} rx={3} className="fill-ink" />
      <T x={382} y={32} bold middle className="fill-on-ink">Invite</T>
      {people.map(([name, role, status], i) => {
        const y = 48 + i * 42;
        const blocked = status === "Blocked";
        return (
          <g key={name}>
            <Sheet x={20} y={y} w={400} h={36} />
            <Person x={42} y={y + 17} className={blocked ? "fill-line" : "fill-rail"} />
            <T x={64} y={y + 23} bold>{name}</T>
            <T x={130} y={y + 23} className="fill-ink-soft">{role}</T>
            <T x={344} y={y + 23} bold className={blocked ? "fill-signal" : "fill-clear"}>{status}</T>
          </g>
        );
      })}
      <T x={20} y={206} bold>AI preset</T>
      {presets.map(([name, strength], i) => {
        const x = 20 + i * 136;
        const chosen = i === 0;
        return (
          <g key={name}>
            <rect x={x} y={220} width={128} height={100} strokeWidth={chosen ? 3 : 1} className={`fill-sheet ${chosen ? "stroke-ink" : "stroke-line"}`} />
            <circle cx={x + 18} cy={240} r={7} strokeWidth={2} className="fill-sheet stroke-ink" />
            {chosen && <circle cx={x + 18} cy={240} r={3.5} className="fill-ink" />}
            <T x={x + 12} y={272} bold>{name}</T>
            {[0, 1, 2].map((n) => <rect key={n} x={x + 12 + n * 34} y={290} width={28} height={10} className={n < strength ? "fill-rail" : "fill-line"} />)}
          </g>
        );
      })}
    </Picture>
  );
}

function TwoWaysInPicture() {
  return (
    <Picture label="Two ways in. An Excel file with five tabs and AI fixes, or a chat with the AI coach. Both lead to one checked project plan.">
      <T x={20} y={32} bold>Excel, 5 tabs</T>
      <Sheet x={20} y={44} w={186} h={158} />
      {[0, 1, 2].map((row) => [0, 1, 2].map((col) => <rect key={`${row}${col}`} x={30 + col * 56} y={54 + row * 26} width={52} height={20} className="fill-paper" />))}
      <rect x={86} y={80} width={52} height={20} strokeWidth={2} className="fill-signal-pale stroke-signal" />
      <T x={112} y={95} middle className="fill-signal">5 Juen</T>
      {[1, 2, 3, 4, 5].map((n) => (
        <g key={n}>
          <rect x={30 + (n - 1) * 33} y={134} width={29} height={18} className={n === 1 ? "fill-clear" : "fill-clear-pale"} />
          <T x={44 + (n - 1) * 33} y={148} middle className={n === 1 ? "fill-on-ink" : "fill-ink"}>{n}</T>
        </g>
      ))}
      <rect x={30} y={164} width={166} height={28} className="fill-rail-pale" />
      <T x={113} y={183} bold middle>AI fix: 5 June</T>
      <T x={220} y={128} bold middle>or</T>
      <T x={234} y={32} bold>AI coach</T>
      <Sheet x={234} y={44} w={186} h={158} />
      <rect x={272} y={56} width={138} height={42} className="fill-ink" />
      <T x={282} y={73} className="fill-on-ink">We launch in June,</T>
      <T x={282} y={90} className="fill-on-ink">with one payment.</T>
      <rect x={244} y={108} width={146} height={42} className="fill-rail-pale" />
      <T x={254} y={125}>Drafted. What must</T>
      <T x={254} y={142}>be ready first?</T>
      <circle cx={253} cy={176} r={7} className="fill-clear" />
      <T x={266} y={181}>Milestones, tasks</T>
      <Arrow from={[113, 210]} to={[113, 250]} />
      <Arrow from={[327, 210]} to={[327, 250]} />
      <rect x={20} y={260} width={400} height={60} className="fill-ink" />
      <T x={220} y={286} bold middle className="fill-on-ink">One checked project plan</T>
      <T x={220} y={306} middle className="fill-on-ink">Dates and links verified before anything is saved</T>
    </Picture>
  );
}

function TimelinePicture() {
  return (
    <Picture label="A timeline with red critical path bars and a paid milestone. A banner warns that a sprint ends 2 days late, and AI proposes a new plan to review.">
      <rect x={20} y={18} width={400} height={38} className="fill-signal-pale" />
      <rect x={20} y={18} width={5} height={38} className="fill-signal" />
      <T x={36} y={42}><tspan className="font-semibold">Sprint 4 ends 2 days late</tspan> for a paid milestone</T>
      <Sheet x={20} y={68} w={400} h={150} />
      {[120, 220, 320].map((x) => <path key={x} d={`M${x} 68V218`} className="stroke-line" />)}
      <path d="M40 98H318" strokeWidth={6} className="stroke-ink" />
      <path d="M332 98H352" strokeWidth={4} strokeDasharray="4 3" className="stroke-signal" />
      <path d="M354 84V112" strokeWidth={4} className="stroke-signal" />
      <circle cx={320} cy={98} r={13} strokeWidth={4} className="fill-plate stroke-ink" />
      <T x={320} y={103} bold middle className="fill-plate-ink">$</T>
      <rect x={40} y={124} width={130} height={22} className="fill-signal" />
      <T x={48} y={140} bold className="fill-on-ink">Design</T>
      <rect x={170} y={152} width={150} height={22} className="fill-signal" />
      <T x={178} y={168} bold className="fill-on-ink">Build</T>
      <rect x={170} y={124} width={90} height={22} className="fill-rail" />
      <T x={178} y={140} bold className="fill-on-ink">Migrate</T>
      <rect x={210} y={188} width={136} height={8} className="fill-ink-soft" />
      <rect x={346} y={188} width={8} height={8} className="fill-signal" />
      <T x={40} y={198} className="fill-ink-soft">Sprint 4</T>
      <Arrow from={[220, 224]} to={[220, 248]} />
      <Sheet x={20} y={256} w={400} h={64} />
      <T x={34} y={282} bold>AI proposes new trains</T>
      <T x={34} y={303} className="fill-ink-soft">You review before it saves</T>
      <rect x={244} y={273} width={78} height={30} rx={3} className="fill-ink" />
      <T x={283} y={293} bold middle className="fill-on-ink">Save</T>
      <rect x={330} y={273} width={78} height={30} rx={3} className="fill-sheet stroke-ink" />
      <T x={369} y={293} bold middle>Discard</T>
    </Picture>
  );
}

function MyWorkPicture() {
  return (
    <Picture label="The morning focus puts work that blocks a paid milestone first. Dragging its card to Done updates the progress shown on the Gantt.">
      <rect x={20} y={18} width={400} height={28} className="fill-ink" />
      <T x={32} y={37} bold className="fill-on-ink">Morning focus</T>
      <rect x={20} y={46} width={400} height={62} className="fill-sheet stroke-line" />
      <T x={34} y={86} bold className="fill-ink text-[24px]">1</T>
      <T x={62} y={70} bold>Sign in with an email link</T>
      <rect x={62} y={78} width={184} height={22} rx={3} className="fill-plate" />
      <T x={154} y={94} bold middle className="fill-plate-ink">$ Blocks Paid Milestone</T>
      {["In Progress", "In Review", "Done"].map((name, i) => (
        <g key={name}>
          <rect x={20 + i * 136} y={122} width={128} height={104} className="fill-rail-pale" />
          <rect x={20 + i * 136} y={122} width={128} height={4} className="fill-ink" />
          <T x={30 + i * 136} y={146} bold>{name}</T>
        </g>
      ))}
      <rect x={30} y={158} width={108} height={52} strokeWidth={2} strokeDasharray="5 4" className="fill-none stroke-ink-soft" />
      <Arrow from={[146, 184]} to={[294, 184]} />
      <rect x={302} y={158} width={108} height={52} strokeWidth={2} className="fill-sheet stroke-clear" />
      <T x={312} y={180} bold>Sign in</T>
      <path d="M314 194l5 6l10-11" fill="none" strokeWidth={3} className="stroke-clear" />
      <Arrow from={[356, 230]} to={[356, 256]} />
      <T x={20} y={250} bold>The Gantt updates itself</T>
      <Sheet x={20} y={264} w={400} h={56} />
      <rect x={34} y={280} width={330} height={24} className="fill-signal" />
      <T x={44} y={297} bold className="fill-on-ink">Build the portal, 4 of 7 done</T>
    </Picture>
  );
}
