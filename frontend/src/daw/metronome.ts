/** Schedule one audible metronome click at an absolute Web Audio context time. */
export function scheduleMetronomeClick(
  context: BaseAudioContext,
  when: number,
  accented: boolean,
  accentSound: 'high' | 'woodblock' = 'high',
  destination: AudioNode = context.destination,
  onended?: () => void,
): OscillatorNode {
  const oscillator = context.createOscillator()
  const gain = context.createGain()
  const woodblock = accented && accentSound === 'woodblock'
  const length = woodblock ? 0.048 : 0.085
  oscillator.type = woodblock ? 'triangle' : 'sine'
  oscillator.frequency.setValueAtTime(accented ? woodblock ? 1450 : 1760 : 1100, when)
  if (woodblock) oscillator.frequency.exponentialRampToValueAtTime(820, when + 0.014)
  gain.gain.setValueAtTime(0.0001, when)
  gain.gain.exponentialRampToValueAtTime(accented ? 0.5 : 0.28, when + 0.002)
  gain.gain.exponentialRampToValueAtTime(0.0001, when + length)
  oscillator.connect(gain).connect(destination)
  oscillator.onended = () => {
    oscillator.disconnect()
    gain.disconnect()
    onended?.()
  }
  oscillator.start(when)
  oscillator.stop(when + length + 0.005)
  return oscillator
}
