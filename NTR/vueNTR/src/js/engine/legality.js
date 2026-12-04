// Ported from justinkwaugh/tabletop games/napoleons-triumph/src/model/legality.ts @97c318af, MIT License, Copyright (c) 2025 Justin Waugh
// assert and assertExists replace the ones of @tabletop/common.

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
