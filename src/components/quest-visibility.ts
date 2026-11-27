// Selection placeholders are not generated question banks. Keep published
// records visible even when their questions are temporarily unavailable.
export function visibleQuestionBanks<T extends { status: string; question_count: number }>(quests: T[]): T[] {
  return quests.filter(quest => quest.status === "published" || quest.question_count > 0);
}
