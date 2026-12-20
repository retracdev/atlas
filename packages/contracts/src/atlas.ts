import { ThreadId } from "./baseSchemas.ts";

/**
 * Atlas has exactly one conversation. Its id is fixed so every client can open it without a
 * lookup, and the server creates it at startup when it does not exist yet.
 */
export const ATLAS_THREAD_ID = ThreadId.make("a71a5000-0000-4000-8000-000000000001");

export const isAtlasThreadId = (threadId: string): boolean => threadId === ATLAS_THREAD_ID;

/** Title of the project that holds the conversation; never shown as a project in Atlas. */
export const ATLAS_PROJECT_TITLE = "Atlas";
