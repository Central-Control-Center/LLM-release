import { useEffect, useState } from 'react';
import { Keyboard, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

// How far the keyboard reaches above the bottom safe area. Neither system moves this
// modal's bottom buttons by itself (checked on iOS 17.4 and Android 15).
export function useKeyboardInset() {
  const { bottom } = useSafeAreaInsets();
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const ios = Platform.OS === 'ios';
    const show = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', (e) => {
      Keyboard.scheduleLayoutAnimation(e);
      setHeight(e.endCoordinates.height);
    });
    const hide = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', (e) => {
      Keyboard.scheduleLayoutAnimation(e);
      setHeight(0);
    });
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  // Android already leaves the navigation bar out of the keyboard height.
  return Platform.OS === 'ios' ? Math.max(height - bottom, 0) : height;
}
