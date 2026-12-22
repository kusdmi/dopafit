const key = 'dopafit.first-launch.v1';

export const firstLaunch = {
  async seen() { return localStorage.getItem(key) === '1'; },
  async finish() { localStorage.setItem(key, '1'); },
};
