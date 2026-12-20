// What an agent waits for from the person, whatever the agent: a question with its options, the review of the answers
// to several, a plan to approve, or a permission for a tool. Each agent's adapter reads the request the agent shows and
// turns the person's answer into that agent's keys, so the chat's request card names no agent.
import type { Turn } from "./conversation.ts";

/** One option the agent offers. */
export type RequestOption = {
  label: string;
  /** What the option means, in the agent's words; undefined when it gives none. */
  description: string | undefined;
  /** Whether the option is ticked now, on a question that takes several; undefined on any other request. */
  ticked: boolean | undefined;
  /** Whether the person chose it already, on a question they came back to. */
  chosen: boolean;
};

/** One question of a set the agent asks at once: its short name, and whether the person answered it. */
export type RequestTab = { label: string; answered: boolean };

/**
 * What the agent waits for, as its screen shows it now. A set of questions shows one page at a time: a question, then
 * the review of the answers. `cursor` is the option the agent's own list highlights; undefined when none is. `same` is
 * the request's identity, for telling whether two readings show the same request and nothing else: it leaves out what
 * the person changes while answering (ticks, the highlight, typed words), and only the adapter derives it.
 */
export type AgentRequest =
  | {
      kind: "question";
      tabs: readonly RequestTab[];
      /** The index of the question shown among `tabs`. */
      tab: number;
      text: string;
      /** Whether the question takes several options. */
      multiple: boolean;
      options: readonly RequestOption[];
      /** Whether the person may answer in their own words instead. */
      ownAnswer: boolean;
      /** Whether the agent's field for the person's own words is open: its own-words row holds the agent's highlight. */
      ownOpen: boolean;
      cursor: number | undefined;
      same: string;
    }
  | {
      kind: "review";
      tabs: readonly RequestTab[];
      /** Each question's short name and the answer given, as the agent sums them up. */
      answers: readonly { label: string; answer: string }[];
      options: readonly RequestOption[];
      cursor: number | undefined;
      same: string;
    }
  | {
      kind: "plan";
      title: string;
      /** The plan the agent asks to carry out; undefined when neither its screen nor its transcript shows it. */
      plan: string | undefined;
      options: readonly RequestOption[];
      cursor: number | undefined;
      same: string;
    }
  | {
      kind: "permission";
      /** What the agent asks to use, as it names it ("Bash command"), or the heading of a dialog that asks about no tool. */
      title: string;
      /** What the call is for, in the agent's words; undefined when it says nothing. */
      detail: string | undefined;
      /** The command, file or address the call acts on, one line per entry; empty when the dialog names none. */
      subject: readonly string[];
      /** What the agent asks ("Do you want to proceed?"); empty when the dialog asks nothing apart from its title. */
      question: string;
      options: readonly RequestOption[];
      cursor: number | undefined;
      same: string;
      /**
       * The keys that pick each option, by index, when the agent names a key per choice instead of numbering its
       * options; undefined when the options are numbered. Only the adapter reads it.
       */
      keyed?: readonly (readonly string[])[];
    };

/**
 * The person's answer to the request shown: choose one option; tick exactly these options of a question that takes
 * several and move on; answer a question in their own words; go back to the previous question or move on to the next
 * without answering; or dismiss the request as the agent's own Esc does.
 */
export type RequestAnswer =
  | { kind: "choose"; option: number }
  | { kind: "tick"; options: readonly number[] }
  | { kind: "own"; text: string }
  | { kind: "back" }
  | { kind: "skip" }
  | { kind: "dismiss" };

/**
 * Reads what the agent waits for off its screen, with the conversation's turns for what the screen cuts or leaves out.
 *
 * @param {string} screen - The terminal's screen as text, as `hc read` prints it.
 * @param {readonly Turn[]} turns - The conversation's turns as far as they are loaded.
 * @returns {AgentRequest | undefined} The request shown; undefined when the screen shows none the adapter knows.
 */
export type ReadRequest = (screen: string, turns: readonly Turn[]) => AgentRequest | undefined;

/**
 * Keys pressed at once. `when`, when given, must hold of the request read off the screen again before they go: a key
 * that opens a field, and the words typed into it, go as two steps, so no word lands before the field takes it.
 */
export type KeyStep = { keys: readonly string[]; when?: (request: AgentRequest) => boolean };

/**
 * The keys that give the agent the answer to the request as it was read.
 *
 * @param {AgentRequest} request - The request, as the adapter read it off the screen just before.
 * @param {RequestAnswer} answer - The person's answer.
 * @returns {readonly KeyStep[] | undefined} The steps in order, each with key names in the order to press them;
 *   undefined when the answer does not fit the request or the adapter cannot give it with keys.
 */
export type RequestKeys = (request: AgentRequest, answer: RequestAnswer) => readonly KeyStep[] | undefined;

/** How one agent's requests are read and answered. */
export type RequestAdapter = { read: ReadRequest; keys: RequestKeys };
