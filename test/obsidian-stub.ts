/** Minimal runtime stand-in for the `obsidian` package, which ships types only. */
export class TFile {
  path: string;
  basename: string;
  extension = 'md';
  constructor(path = '') {
    this.path = path;
    this.basename = path.split('/').pop()?.replace(/\.md$/, '') ?? '';
  }
}

export const notices: string[] = [];

export class Notice {
  constructor(message: string) {
    notices.push(message);
  }
}
