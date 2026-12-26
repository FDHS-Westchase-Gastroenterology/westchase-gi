"use client";

/* A list a server narrows as someone types: it waits for the typing to
   rest, drops answers to text that has since changed, and keeps the last
   answer up while the next one is on its way (`status` says which). */
export { useAsyncOptions } from "@ui-sdk/react/async-options";
