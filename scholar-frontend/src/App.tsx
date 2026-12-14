import { SnackbarProvider } from 'notistack'
import Home from './Home'

export default function App() {
  return (
    <SnackbarProvider maxSnack={3}>
      <Home />
    </SnackbarProvider>
  )
}
