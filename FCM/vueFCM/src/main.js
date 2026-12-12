import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import i18n from './i18n' // Import from your central file

document.documentElement.dataset.obgBuild = "2026-12-12" // cache-bust after server move

const app = createApp(App)
app.use(i18n)
app.use(createPinia())

app.mount('#app')
