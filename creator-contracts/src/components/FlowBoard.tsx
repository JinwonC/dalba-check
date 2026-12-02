import type { T } from "@/lib/i18n";

// The whole process as a walk-through with real screens: what the manager does
// on the left, what the creator does on the right, numbered top to bottom.

type Step = { who: "B" | "C"; img: string; title: string; text: string };

const STEPS: Step[] = [
  { who: "B", img: "b1-new", title: "Write the agreement", text: "In “+ New agreement”, enter the campaign, handle, videos per product, months and fee, then save." },
  { who: "B", img: "b2-link", title: "Send the home link", text: "Copy the “Creator's home link” on the agreement page and send it to the creator. There is one link per creator." },
  { who: "C", img: "c3-home", title: "Open the home link", text: "The creator sees their campaigns and what to do on one page, and opens the one that needs them." },
  { who: "C", img: "c4-terms", title: "Check the terms and the agreement", text: "The key terms come first, then the full agreement. If something is wrong they press “Request changes”." },
  { who: "C", img: "c5-bank", title: "Enter bank details", text: "They enter the account to be paid to. In the US, the routing number and SWIFT code are required." },
  { who: "C", img: "c6-invoice", title: "Check the invoice", text: "The invoice is made from what they entered. They do not send their own." },
  { who: "C", img: "c7-sign", title: "Sign", text: "They enter their name and email and type their name to sign. You get a notification email." },
  { who: "B", img: "b8-list", title: "See that it is signed", text: "The agreement moves to step 2 “Approval and stamp” on the list and is marked as yours to do." },
  { who: "B", img: "b9-stamp", title: "Request the stamp, then mark it received", text: "“Save to Google Drive” → “Request stamp”. One row goes to the sheet. When the stamped copy arrives, click “Company stamp received”." },
  { who: "C", img: "c11-upload", title: "Upload a draft", text: "Each video has its own card. They pick the video from their phone and upload it. Nothing is posted before approval." },
  { who: "B", img: "b12-review", title: "Review the draft and give feedback", text: "Pause the video, draw a box and write the note. Then “Request changes” or “Approve draft”." },
  { who: "C", img: "c13-feedback", title: "Read the feedback, upload a new version", text: "Tapping a note pauses at that moment and shows the box. They upload version 2 in the same card." },
  { who: "B", img: "b14-approve", title: "Check the new version and approve", text: "Your earlier feedback sits beside it. Tick what was fixed and click “Approve draft”." },
  { who: "C", img: "c15-publish", title: "Post, then send the link and Spark code", text: "After approval they post the video and enter its link and Spark code." },
  { who: "B", img: "b16-transfer", title: "Content complete, then the transfer request", text: "“Content complete” → enter the request date, expected date and purpose → “Record transfer request”. When it is paid, click “Transfer sent”." },
  { who: "C", img: "c17-done", title: "Done", text: "The work moves to “Finished” on their home page and they get an email that payment was sent." },
];
// The step each phase starts at.
const PHASES: Record<number, string> = { 1: "Agreement and signature", 9: "Stamp", 10: "Content", 15: "Transfer" };

export default function FlowBoard({ t }: { t: T }) {
  let phase = 0;
  return (
    <div className="fb">
      <div className="fb-heads">
        <div className="b">
          BRAND<small>{t("Manager screens")}</small>
        </div>
        <div className="c">
          CREATOR<small>{t("Creator screens (English, phone)")}</small>
        </div>
      </div>
      <div className="fb-flow">
        {STEPS.map((s, i) => {
          const n = i + 1;
          const card = (
            <div className="fb-card">
              <div className="fb-cap">
                <span className="fb-who">{s.who === "B" ? "BRAND" : "CREATOR"}</span>
                <h3>{t(s.title)}</h3>
                <p>{t(s.text)}</p>
              </div>
              <figure className={s.who === "B" ? "fb-shot wide" : "fb-shot phone"}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/flow/${s.img}.jpg`} alt="" loading="lazy" />
              </figure>
            </div>
          );
          return (
            <div key={s.img}>
              {PHASES[n] && (
                <div className="fb-phase">
                  <b>{++phase}</b>
                  {t(PHASES[n])}
                </div>
              )}
              <div className={s.who === "B" ? "fb-row brand" : "fb-row creator"}>
                <div className="fb-cell">{s.who === "B" && card}</div>
                <div className="fb-rail">
                  <span className="fb-num">{n}</span>
                </div>
                <div className="fb-cell">{s.who === "C" && card}</div>
              </div>
            </div>
          );
        })}
      </div>
      <p className="small muted" style={{ textAlign: "center", marginTop: 18 }}>
        {t("The red outline marks what to press or check at each step. The screens show test data.")}
      </p>
    </div>
  );
}
