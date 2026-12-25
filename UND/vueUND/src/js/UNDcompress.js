import { gzipSync, gunzipSync, strFromU8, strToU8 } from "fflate"

export function bytesToBase64(bytes) {
	const chunkSize = 0x8000
	let binary = ""
	for (let offset = 0; offset < bytes.length; offset += chunkSize) {
		const chunk = bytes.subarray(offset, offset + chunkSize)
		for (let index = 0; index < chunk.length; index++) binary += String.fromCharCode(chunk[index])
	}
	return btoa(binary)
}

export function base64ToBytes(value) {
	const binary = atob(value)
	const bytes = new Uint8Array(binary.length)
	for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
	return bytes
}

export function compress(data) {
	const json = typeof data === "string" ? data : JSON.stringify(data)
	const bytes = gzipSync(strToU8(json), { level: 9, mtime: 0 })
	return bytesToBase64(bytes)
}

export function decompress(value) {
	if (!value) return null
	const text = strFromU8(gunzipSync(base64ToBytes(value)))
	return text
}

export function compressJSON(data) {
	return compress(JSON.stringify(data))
}

export function decompressJSON(value) {
	const text = decompress(value)
	return text ? JSON.parse(text) : null
}
