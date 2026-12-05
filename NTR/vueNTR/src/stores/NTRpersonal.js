import { defineStore } from 'pinia'
import { ref } from 'vue'

export const usePersonalStore = defineStore('personal', () => {
  const name = ref('')
  return { name }
})
