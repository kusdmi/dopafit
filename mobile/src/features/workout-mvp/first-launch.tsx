import { Image, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { radius, space } from './theme';
import { Action, Brand, Copy } from './ui';

const photo = require('../../../assets/first-launch.webp') as number;

export function FirstLaunch({ intro, next, signIn, register }: {
  intro: boolean; next(): void; signIn(): void; register(): void;
}) {
  const { height, width } = useWindowDimensions();
  if (intro) return <View style={styles.intro}>
    <Image source={photo} resizeMode="cover" accessible={false}
      style={[styles.photo, { height: Math.min(424, Math.max(220, height * 0.51)) }]} />
    <View style={styles.quote}>
      <Copy kind="display">Твоё <Text style={styles.regular}>{'тело —\n'}</Text>твоя <Text style={styles.regular}>крепость.</Text></Copy>
      <Copy kind="title"><Text style={styles.regular}>Укрепляй </Text>{'её\n'}<Text style={styles.regular}>каждый </Text>день.</Copy>
      <Copy kind="muted">Начни свой путь к силе и дисциплине.</Copy>
    </View>
    <Action label="Далее" tone="primary" onPress={next} />
  </View>;
  return <View style={styles.welcome}>
    <View style={styles.brand}><Brand width={Math.min(285, width - space.lg * 2)} originalMark /></View>
    <View style={styles.actions}>
      <Action label="Войти" tone="primary" onPress={signIn} />
      <Action label="Регистрация" onPress={register} />
    </View>
  </View>;
}

const styles = StyleSheet.create({
  intro: { flexGrow: 1, gap: space.xl, paddingTop: space.lg, justifyContent: 'space-between' },
  photo: { width: '100%', borderRadius: radius.sheet },
  quote: { gap: space.sm },
  regular: { fontFamily: 'Manrope500' },
  welcome: { flexGrow: 1, minHeight: 390 },
  brand: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingBottom: space.xl },
  actions: { gap: space.sm },
});
