import { Button, Stack } from "@earendil-works/elanor-react";
import type { Static } from "@earendil-works/pi-roam/v1";
import { ErrorLine, type RequestFormProps, useMessages } from "@earendil-works/pi-roam/v1/web";
import { messages } from "./messages.ts";
import type { McpToolApproval } from "./tool-approval.ts";

type Props = RequestFormProps<Static<typeof McpToolApproval.input>, Static<typeof McpToolApproval.answer>>;

export function McpToolApprovalForm({ input, canAnswer, answer, pending, refreshing, failed, compact, openSheet }: Props) {
	const { t } = useMessages(messages);
	if (!canAnswer || refreshing) return null;
	return (
		<Stack align="stretch" gap="small">
			{failed && <ErrorLine text={t("toolApprovalFailed")} />}
			{compact ? <Button disabled={pending} onClick={openSheet}>{t("toolApprovalReview")}</Button> : (
				<>
					<p><bdi>{input.serverName}</bdi> · <code><bdi>{input.tool}</bdi></code></p>
					<p>{t("toolApprovalExact")}</p>
					<pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{input.arguments}</pre>
					<Stack align="start" gap="small">
						<Button disabled={pending} onClick={() => void answer({ allow: false })}>{t("toolApprovalReject")}</Button>
						<Button disabled={pending} onClick={() => void answer({ allow: true })}>{t("toolApprovalAccept")}</Button>
					</Stack>
				</>
			)}
		</Stack>
	);
}
