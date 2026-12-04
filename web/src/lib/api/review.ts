import { useMutation, useQueryClient } from "@tanstack/react-query";

import { api } from "./client";
import { documentQueryKey, irQueryKey } from "./documents";
import { ApiError, detailMessage } from "./errors";
import { questionsQueryKey } from "./questions";
import type { components } from "./schema";

export type FieldEdit = components["schemas"]["FieldEdit"];
type ReviewResponse = components["schemas"]["ReviewResponse"];

/**
 * After a review action: the response carries the new (masked) IR. The questions may change
 * (a cleared field is asked again) and the document's status too (a change removes the filled
 * PDF), so both are loaded again.
 */
function useApplyReview(documentId: string) {
  const queryClient = useQueryClient();
  return async (data: ReviewResponse) => {
    queryClient.setQueryData(irQueryKey(documentId), data.ir);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: questionsQueryKey(documentId) }),
      queryClient.invalidateQueries({ queryKey: documentQueryKey(documentId), exact: true }),
    ]);
  };
}

/** Edit, clear, confirm or unconfirm one field (PATCH /fields/{id}). */
export function useEditField(documentId: string) {
  const apply = useApplyReview(documentId);
  return useMutation({
    mutationFn: async ({ fieldId, edit }: { fieldId: string; edit: FieldEdit }) => {
      const { data, error, response } = await api.PATCH(
        "/api/v1/documents/{document_id}/fields/{field_id}",
        { params: { path: { document_id: documentId, field_id: fieldId } }, body: edit },
      );
      if (data) {
        return data;
      }
      throw new ApiError(detailMessage(error, "The change could not be saved."), response.status);
    },
    onSuccess: apply,
  });
}

/** "Confirm all" (P5-D7); resolves to how many fields it confirmed. */
export function useConfirmAll(documentId: string) {
  const apply = useApplyReview(documentId);
  return useMutation({
    mutationFn: async (): Promise<ReviewResponse> => {
      const { data, error, response } = await api.POST(
        "/api/v1/documents/{document_id}/confirm-all",
        { params: { path: { document_id: documentId } } },
      );
      if (data) {
        return data;
      }
      throw new ApiError(detailMessage(error, "Confirm all failed."), response.status);
    },
    onSuccess: apply,
  });
}

/** Queues the filled PDF of the confirmed fields; resolves to the render job's id. */
export function useRender(documentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (): Promise<string> => {
      const { data, error, response } = await api.POST("/api/v1/documents/{document_id}/render", {
        params: { path: { document_id: documentId } },
      });
      if (data) {
        return data.job_id;
      }
      throw new ApiError(detailMessage(error, "The PDF could not be made."), response.status);
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: documentQueryKey(documentId), exact: true }),
  });
}

/** Fetches the filled PDF with the session cookie and saves it under the given name. */
export async function downloadOutput(documentId: string, filename: string): Promise<void> {
  const { data, response } = await api.GET("/api/v1/documents/{document_id}/output", {
    params: { path: { document_id: documentId } },
    parseAs: "blob",
  });
  if (!response.ok || !(data instanceof Blob)) {
    throw new ApiError(
      response.status === 404
        ? "The filled PDF is out of date. Make it again."
        : "The filled PDF could not be downloaded.",
      response.status,
    );
  }
  const url = URL.createObjectURL(data);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  // Some browsers start the save after click() returns; revoke the URL a little later.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
