import { Outlet } from 'react-router-dom'
import { TitleBar } from './TitleBar'
import { Sidebar } from './Sidebar'

export function Layout() {
  return (
    <div className="flex flex-col h-full overflow-hidden">
      <TitleBar />
      <div className="flex flex-1 overflow-hidden">
        <Sidebar />
        <main className="flex-1 overflow-hidden min-w-0" id="main-content">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
