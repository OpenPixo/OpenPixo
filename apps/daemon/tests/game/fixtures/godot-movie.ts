const size = (bytes: number) => { const field = Buffer.alloc(4); field.writeUInt32LE(bytes); return field; };

/** A recording laid out as Godot's movie writer lays it out: pictures and sound in turn, odd ones padded. */
export function godotMovieBytes(pictures: Buffer[]): Buffer {
  const chunk = (tag: string, data: Buffer) => [Buffer.from(tag), size(data.length), data, Buffer.alloc(data.length & 1)];
  const movie = pictures.flatMap(picture => [...chunk('00db', picture), ...chunk('01wb', Buffer.from('00db'))]);
  return Buffer.concat([Buffer.from('RIFF'), size(0), Buffer.from('AVI LIST'), size(4), Buffer.from('hdrlLIST'), size(4), Buffer.from('movi'),
    ...movie, Buffer.from('idx1'), size(4), Buffer.from('00db')]);
}
