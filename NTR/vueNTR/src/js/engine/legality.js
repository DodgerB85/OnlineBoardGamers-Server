// assert and assertExists are the local guards the engine throws with.

export class IllegalPlay extends Error {}

export function assert(condition, message) {
  if (!condition) {
    throw new Error(message)
  }
}

export function assertExists(value, message) {
  if (value === undefined || value === null) {
    throw new Error(message)
  }
  return value
}

export function legal(condition, reason) {
  if (!condition) {
    throw new IllegalPlay(reason)
  }
}

export function distinct(values) {
  return new Set(values).size === values.length
}

export function whyIllegal(check) {
  try {
    check()
    return undefined
  } catch (error) {
    if (error instanceof IllegalPlay) {
      return error.message
    }
    throw error
  }
}

export function isLegal(check) {
  return whyIllegal(check) === undefined
}
