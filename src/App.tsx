import { useEffect } from 'react';
import { Ride } from './components/Ride';
import { Setup } from './components/Setup';
import { unlock } from './lib/alarm';
import { useRide } from './lib/useRide';

export function App() {
  const ride = useRide();
  useEffect(() => {
    window.addEventListener('pointerdown', unlock);
    return () => window.removeEventListener('pointerdown', unlock);
  }, []);
  return ride.tracker ? <Ride ride={ride} tracker={ride.tracker} /> : <Setup onStart={ride.begin} />;
}
