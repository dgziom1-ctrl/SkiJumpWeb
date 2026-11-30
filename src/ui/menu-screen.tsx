import { MENU_TEXT as M } from "../text/online-text";
import { useRef, useState, type ChangeEvent, type RefObject } from "react";
import { originalHillChoices, type HillChoice } from "../game/hill-choice";
import { SOURCE_CODE_URL, versionLabel } from "../game/version";
import { readOriginalHills } from "../original/original-hills";
import type { GameFiles } from "../storage/game-files-store";
import { UI_TEXT } from "../text/ui-text";
import { gameFilesOutcome } from "./game-files-choice";
import { OfflineNotice, Subtitle, UpdateCheck, UpdateNotice, useLastingWait } from "./offline-notice";
import { useEntryFocus } from "./use-entry-focus";
import type { OfflineSupportView } from "./use-offline-state";

interface Props {
  onMultiplayer: () => void;
  originalCount: number;
  gameFiles: GameFiles;
  /** Whether chosen files are kept for the next visit (false: only until the page closes). */
  filesRemembered: boolean;
  onGameFiles: (files: GameFiles) => void;
  onForgetFiles: () => void;
  persistent: boolean;
  /** Whether replays can be stored only for this visit: the browser store keeps failing. */
  replaysNotStored: boolean;
  /** Whether the game can start without a network, and the means to check for and install a new release. */
  offline: OfflineSupportView;
  /** Whether the address of the page asked for the diagnostics: the note about offline play then names errors. */
  diagnostics: boolean;
  /** Opens another screen of the game. */
  onOpen: (
    screen: "hills" | "contest-setup" | "replays" | "outfit" | "settings" | "howto" | "install" | "about",
  ) => void;
  onOriginalHills: (hills: HillChoice[]) => void;
  /** The line that tells the kept competition; null when none is kept. */
  kept: string | null;
  /** Goes on with the kept competition; gives back why it cannot instead. */
  onResume: () => string | null;
  /** Whether the heading takes the keyboard focus when the screen appears. */
  focusOnEntry: boolean;
}

async function bytesOf(files: FileList, name: string): Promise<Uint8Array | undefined> {
  const file = Array.from(files).find((f) => f.name.toLowerCase() === name);
  return file ? new Uint8Array(await file.arrayBuffer()) : undefined;
}

/**
 * The name of the game, its version with the check for a new one, the game it follows, and the note of a waiting
 * release.
 */
function MenuHeader({
  headingRef,
  offline: { state, updates },
}: {
  headingRef: RefObject<HTMLHeadingElement | null>;
  offline: OfflineSupportView;
}) {
  // The same moment the note of a waiting release appears: from then on the note alone says it.
  const noteShown = useLastingWait(state?.updateWaiting === true);
  const version = versionLabel();
  return (
    <header>
      <h1 className="title" tabIndex={-1} ref={headingRef}>
        {UI_TEXT.appName}
      </h1>
      {updates ? (
        <UpdateCheck version={version} updates={updates} noteShown={noteShown} failures={state?.updateFailures ?? 0} />
      ) : (
        <Subtitle version={version} />
      )}
      <p className="note homage">{UI_TEXT.menu.homage}</p>
      <UpdateNotice state={state} updates={updates} />
    </header>
  );
}

/** The foot of the menu: the link to the source code, in a new tab. */
function SourceLink() {
  return (
    <footer className="menu-footer">
      <a className="note" href={SOURCE_CODE_URL} target="_blank" rel="noopener noreferrer">
        {UI_TEXT.menu.sourceCode}
      </a>
    </footer>
  );
}

/** The button that resumes the kept competition, with the line that tells it under it; a refusal goes to `onRefused`. */
function ResumeChoice({
  kept,
  onResume,
  onRefused,
}: {
  kept: string;
  onResume: () => string | null;
  onRefused: (text: string) => void;
}) {
  return (
    <>
      <button
        type="button"
        className="pixel-button"
        aria-describedby="kept-contest"
        onClick={() => {
          const refused = onResume();
          if (refused !== null) onRefused(refused);
        }}
      >
        {UI_TEXT.menu.resumeCompetition}
      </button>
      <p className="note" id="kept-contest">
        {kept}
      </p>
    </>
  );
}

export function MenuScreen({
  onMultiplayer,
  originalCount,
  gameFiles,
  filesRemembered,
  onGameFiles,
  onForgetFiles,
  persistent,
  replaysNotStored,
  offline,
  diagnostics,
  onOpen,
  onOriginalHills,
  kept,
  onResume,
  focusOnEntry,
}: Props) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEntryFocus(headingRef, focusOnEntry);
  const [section, setSection] = useState<"main" | "competitions">("main");
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  const onFiles = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.currentTarget.files;
    if (!files || files.length === 0) return;
    // Files may come one at a time (some pickers allow only one), so new ones join those chosen before.
    const exe = (await bytesOf(files, "dsj.exe")) ?? gameFiles.exe;
    const dat = (await bytesOf(files, "dsj.dat")) ?? gameFiles.dat;
    const outcome = gameFilesOutcome({ ...(exe ? { exe } : {}), ...(dat ? { dat } : {}) }, (exeBytes, datBytes) =>
      originalHillChoices(readOriginalHills(exeBytes, datBytes)),
    );
    if (outcome.keep) onGameFiles(outcome.keep);
    if (outcome.hills) onOriginalHills(outcome.hills);
    setMessage(outcome.message);
  };

  return (
    <main className="screen pl-menu">
      <MenuHeader headingRef={headingRef} offline={offline} />
      <hr className="rule" />
      {section === "main" ? (
        <nav className="menu pl-main-choices" aria-label={UI_TEXT.menu.navigation}>
          <button type="button" className="pixel-button" onClick={() => setSection("competitions")}>
            {M.competitions}
          </button>
          <button type="button" className="pixel-button" onClick={onMultiplayer}>
            {M.multiplayer}
          </button>
          <button type="button" className="pixel-button" onClick={() => onOpen("outfit")}>
            {M.profile}
          </button>
          <button type="button" className="pixel-button" onClick={() => onOpen("settings")}>
            {M.settings}
          </button>
        </nav>
      ) : (
        <nav className="menu pl-competition-choices" aria-label={M.competitions}>
          {kept !== null && (
            <ResumeChoice kept={kept} onResume={onResume} onRefused={(text) => setMessage({ text, error: true })} />
          )}
          <button type="button" className="pixel-button" onClick={() => onOpen("contest-setup")}>
            {M.newCompetition}
          </button>
          <button type="button" className="pixel-button" onClick={() => onOpen("hills")}>
            {M.training}
          </button>
          <details className="pl-fold">
            <summary>{M.originalHills}</summary>
            <div className="pl-fold-body">
              <label className="pixel-button file-label">
                {UI_TEXT.menu.loadFiles}
                <input type="file" multiple onChange={(e) => void onFiles(e)} />
              </label>
              <p className="note">{UI_TEXT.menu.filesHelp}</p>
              {gameFiles.exe && (
                <div className="files-status">
                  <p className="note">
                    {UI_TEXT.menu.originalCount(originalCount)}
                    {filesRemembered
                      ? UI_TEXT.menu.filesRemembered(gameFiles.dat !== undefined)
                      : UI_TEXT.menu.filesNotRemembered}
                  </p>
                  {filesRemembered && (
                    <button
                      type="button"
                      className="pixel-button small-button"
                      onClick={() => {
                        onForgetFiles();
                        setMessage({ text: UI_TEXT.menu.filesForgotten, error: false });
                      }}
                    >
                      {UI_TEXT.menu.forgetFiles}
                    </button>
                  )}
                </div>
              )}
            </div>
          </details>
          <button type="button" className="pixel-button" onClick={() => setSection("main")}>
            {UI_TEXT.back}
          </button>
        </nav>
      )}
      {!persistent && <p className="note error">{UI_TEXT.menu.notPersistent}</p>}
      {replaysNotStored && <p className="note error">{UI_TEXT.menu.replaysNotStored}</p>}
      {message && section === "competitions" && (
        <p className={message.error ? "note error" : "note"} role="status">
          {message.text}
        </p>
      )}
      <OfflineNotice
        state={offline.state}
        onRetry={offline.updates?.retryReadiness}
        onReinstall={offline.updates?.reinstall}
        diagnostics={diagnostics}
      />
      <SourceLink />
    </main>
  );
}
