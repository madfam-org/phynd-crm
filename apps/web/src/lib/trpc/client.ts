import type { AppRouter } from '@phynd/api'
import { createTRPCReact } from '@trpc/react-query'
import type { inferRouterInputs, inferRouterOutputs } from '@trpc/server'
import type { ComponentType, ReactNode } from 'react'

type RouterInputs = inferRouterInputs<AppRouter>
type RouterOutputs = inferRouterOutputs<AppRouter>
type RouterInputRecord<TRouter extends keyof RouterInputs> = NonNullable<RouterInputs[TRouter]>
type RouterOutputRecord<TRouter extends keyof RouterOutputs> = NonNullable<RouterOutputs[TRouter]>

interface QueryOptions<TOutput> {
  enabled?: boolean
  initialData?: TOutput
  /** `keepPreviousData`: keep the last rows on screen while a new search loads. */
  placeholderData?: (previous: TOutput | undefined) => typeof previous
  refetchInterval?: false | number
  retry?: boolean | number
}

interface QueryResult<TOutput> {
  data: TOutput
  error: Error | null
  isError: boolean
  isLoading: boolean
  isPending: boolean
  isPlaceholderData: boolean
  refetch: () => Promise<unknown>
}

type Page<TOutput> = Extract<TOutput, { nextCursor: string | null }>

interface InfinitePages<TOutput> {
  pages: Page<TOutput>[]
  pageParams: (string | null)[]
}

interface InfiniteQueryOptions<TOutput> {
  getNextPageParam: (lastPage: Page<TOutput>) => string | null
  initialData?: InfinitePages<TOutput>
  /** `keepPreviousData`: keep the last rows on screen while a new search loads. */
  placeholderData?: (previous: InfinitePages<TOutput> | undefined) => typeof previous
  refetchInterval?: false | number
}

interface InfiniteQueryResult<TOutput> {
  data: InfinitePages<TOutput> | undefined
  fetchNextPage: () => Promise<unknown>
  hasNextPage: boolean
  isError: boolean
  isFetchingNextPage: boolean
  isPlaceholderData: boolean
}

interface MutationOptions<TInput, TOutput> {
  onError?: (err: Error, variables: TInput | undefined, context: unknown) => void
  onSettled?: (data: TOutput | undefined, err: Error | null) => void
  onSuccess?: (
    data: TOutput,
    variables: TInput | undefined,
    context: unknown,
  ) => void | Promise<void>
}

interface MutationResult<TInput, TOutput> {
  data: TOutput | undefined
  error: Error | null
  isError: boolean
  isPending: boolean
  isSuccess: boolean
  mutate: (input?: TInput, options?: MutationOptions<TInput, TOutput>) => void
  mutateAsync: (input?: TInput, options?: MutationOptions<TInput, TOutput>) => Promise<TOutput>
  reset: () => void
}

interface ProcedureCompat<TInput, TOutput> {
  useMutation: (options?: MutationOptions<TInput, TOutput>) => MutationResult<TInput, TOutput>
  /** For a list that takes `cursor` and answers `nextCursor`; the cursor is set for you. */
  useInfiniteQuery: (
    input: TInput,
    options: InfiniteQueryOptions<TOutput>,
  ) => InfiniteQueryResult<TOutput>
  useQuery: (input?: TInput, options?: QueryOptions<TOutput>) => QueryResult<TOutput>
}

type RouterCompat = {
  [TRouter in keyof RouterOutputs]-?: {
    [TProcedure in keyof RouterOutputRecord<TRouter>]-?: ProcedureCompat<
      TProcedure extends keyof RouterInputRecord<TRouter>
        ? RouterInputRecord<TRouter>[TProcedure]
        : never,
      RouterOutputRecord<TRouter>[TProcedure]
    >
  }
}

type UtilsCompat = {
  [TRouter in keyof RouterOutputs]-?: {
    [TProcedure in keyof RouterOutputRecord<TRouter>]-?: {
      invalidate: (input?: unknown) => Promise<void>
    }
  }
}

type LooseProcedureCompat = ProcedureCompat<unknown, unknown>
type RequiredRouterNamespaceCompat = {
  [TRouter in keyof RouterOutputs]-?: Record<string, LooseProcedureCompat>
}
type RequiredUtilsNamespaceCompat = {
  [TRouter in keyof RouterOutputs]-?: Record<
    string,
    { invalidate: (input?: unknown) => Promise<void> }
  >
}

type TrpcProviderCompat = ComponentType<{
  children?: ReactNode
  client: unknown
  queryClient: unknown
}>

type TrpcBuildCompat = RequiredRouterNamespaceCompat &
  RouterCompat & {
    Provider: TrpcProviderCompat
    createClient: (options: unknown) => unknown
    useUtils: () => RequiredUtilsNamespaceCompat & UtilsCompat
  }

// tRPC v11 RC can widen the workspace router record during Dockerized Next builds,
// exposing the protected-intersection collision sentinel instead of the decorated
// procedure map. Keep runtime AppRouter wiring while preserving enough inferred
// input/output typing for production typecheck until the package export path is fixed.

export const trpc = createTRPCReact<AppRouter>() as unknown as TrpcBuildCompat
