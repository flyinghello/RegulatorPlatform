/* eslint-disable react-refresh/only-export-components -- Shared learning queue and its provider. */
import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createLearningQueue } from './learning/learning-queue'

type LearningQueue = ReturnType<typeof createLearningQueue>
const LearningContext = createContext<LearningQueue | null>(null)

export function LearningProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const [queue] = useState(() => createLearningQueue(userId))
  useEffect(() => {
    queue.start()
    return () => queue.stop()
  }, [queue])
  return <LearningContext.Provider value={queue}>{children}</LearningContext.Provider>
}

export function useLearningQueue() {
  const queue = useContext(LearningContext)
  if (!queue) throw new Error('学习记录需要登录后使用')
  return queue
}

export function usePendingLearningCount() {
  const queue = useLearningQueue()
  return useSyncExternalStore(queue.subscribe, queue.pendingCount, () => 0)
}
