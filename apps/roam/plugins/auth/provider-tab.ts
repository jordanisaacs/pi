// Keep the sign-in form visible while the provider prepares its URL.
// AttemptSteps renders the direct link when the URL arrives. Firefox can
// otherwise leave the user on an empty tab with no visible error.
import type { Attempt, AttemptId } from "./contract.ts";

export type ProviderTab = {
	open(): void;
	waitFor(attempt: AttemptId): void;
	drop(): void;
};

const inlineTab: ProviderTab = {
	open() {},
	waitFor() {},
	drop() {},
};

export function useProviderTab(_shown: Attempt | undefined): ProviderTab {
	return inlineTab;
}
