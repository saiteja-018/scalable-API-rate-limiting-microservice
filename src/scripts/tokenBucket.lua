--[[
  Token Bucket Rate Limiting — Atomic Lua Script for Redis
  =========================================================
  This script executes atomically on the Redis server, preventing
  race conditions that would arise from a read-modify-write cycle
  in application code.

  KEYS[1]  = Redis hash key  →  "ratelimit:{clientId}:{path}"
  ARGV[1]  = maxRequests     →  maximum bucket capacity (integer)
  ARGV[2]  = windowSeconds   →  refill window in seconds (integer)
  ARGV[3]  = nowMs           →  current UNIX timestamp in milliseconds (integer)

  Returns a Redis array (table) of 4 values:
    [1]  allowed      →  1 (allowed) or 0 (rate limited)
    [2]  remaining    →  tokens remaining AFTER this request
    [3]  resetTimeMs  →  UNIX ms at which the bucket will be full again
    [4]  retryAfterMs →  ms to wait if denied (0 when allowed)
]]

local key           = KEYS[1]
local maxRequests   = tonumber(ARGV[1])
local windowSeconds = tonumber(ARGV[2])
local nowMs         = tonumber(ARGV[3])

-- Derive refill rate: tokens per millisecond
local refillRatePerMs = maxRequests / (windowSeconds * 1000)

-- Fetch stored state from the hash
local stored = redis.call('HMGET', key, 'tokens', 'lastRefillMs')
local tokens       = tonumber(stored[1])
local lastRefillMs = tonumber(stored[2])

-- Initialise bucket on first access
if tokens == nil or lastRefillMs == nil then
  tokens       = maxRequests
  lastRefillMs = nowMs
end

-- Calculate how many tokens have been refilled since last check
local elapsedMs      = nowMs - lastRefillMs
local tokensToAdd    = elapsedMs * refillRatePerMs
tokens = math.min(maxRequests, tokens + tokensToAdd)
lastRefillMs = nowMs

-- Time (ms) until bucket fills completely from current level
local msUntilFull = math.ceil((maxRequests - tokens) / refillRatePerMs)
local resetTimeMs = nowMs + msUntilFull

-- Decision: consume one token or reject
local allowed
local retryAfterMs

if tokens >= 1 then
  tokens    = tokens - 1
  allowed   = 1
  retryAfterMs = 0
else
  -- Calculate ms until at least 1 token is available
  local msUntilOneToken = math.ceil((1 - tokens) / refillRatePerMs)
  allowed   = 0
  retryAfterMs = msUntilOneToken
end

-- Persist new state back to Redis
-- TTL = windowSeconds + 1 to avoid stale keys for inactive clients
redis.call('HMSET', key,
  'tokens',       tokens,
  'lastRefillMs', lastRefillMs
)
redis.call('EXPIRE', key, windowSeconds + 1)

-- Return: allowed, remaining (floor), resetTimeMs, retryAfterMs
return {allowed, math.floor(tokens), resetTimeMs, retryAfterMs}
