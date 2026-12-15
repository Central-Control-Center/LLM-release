import { Stack } from 'expo-router';
import { stackScreenOptions } from '../../../ui/nav';

export default function TabStack() {
  return <Stack screenOptions={stackScreenOptions} />;
}
