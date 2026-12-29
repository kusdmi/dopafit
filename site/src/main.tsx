import React from 'react'
import ReactDOM from 'react-dom/client'
import App from "./app/App"
import './styles/index.css'

const root = document.getElementById('root')!
const app = <React.StrictMode><App /></React.StrictMode>

// В собранном сайте текст страницы уже есть в HTML, при разработке корень пустой.
if (root.firstElementChild) ReactDOM.hydrateRoot(root, app)
else ReactDOM.createRoot(root).render(app)
