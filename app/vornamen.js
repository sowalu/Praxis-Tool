// Vor- und Nachname aus einem einzigen Namensfeld schätzen, z. B. aus einer Cal.com-Buchung,
// in der die Person selbst einträgt, in welcher Reihenfolge auch immer.
// Erkannt wird über eine Liste üblicher Vornamen; ein Treffer ist eine Schätzung, keine Gewissheit.

const VORNAMEN = new Set([
  'Adam', 'Adelheid', 'Adrian', 'Adriana', 'Agathe', 'Agnes', 'Ahmed', 'Aileen', 'Alba', 'Albert', 'Alessia',
  'Alexa', 'Alexander', 'Alexandra', 'Alfred', 'Ali', 'Alice', 'Alina', 'Aline', 'Alma', 'Alois', 'Amalia',
  'Amelie', 'Amira', 'Ana', 'Anastasia', 'Andi', 'Andrea', 'Andreas', 'Andrej', 'Angela', 'Angelika', 'Anika',
  'Anita', 'Anja', 'Anna', 'Annabell', 'Anne', 'Annelies', 'Anneliese', 'Annemarie', 'Annette', 'Antje',
  'Anton', 'Antonia', 'Antonie', 'Ariane', 'Armin', 'Arnold', 'Arthur', 'Astrid', 'Aurelia', 'Ava', 'Ayse',
  'Barbara', 'Beate', 'Beatrice', 'Beatrix', 'Ben', 'Benedikt', 'Benjamin', 'Benno', 'Bernadette', 'Bernd',
  'Bernhard', 'Berta', 'Bertha', 'Bettina', 'Bianca', 'Birgit', 'Brigitta', 'Brigitte', 'Bruno', 'Burgi',
  'Carina', 'Carla', 'Carmen', 'Carola', 'Caroline', 'Cecilia', 'Celina', 'Charlotte', 'Chiara', 'Christa',
  'Christian', 'Christiane', 'Christina', 'Christine', 'Christl', 'Christoph', 'Clara', 'Claudia', 'Claus',
  'Clemens', 'Corinna', 'Cornelia', 'Dagmar', 'Daniel', 'Daniela', 'Daria', 'David', 'Dejan', 'Denise',
  'Dennis', 'Diana', 'Dieter', 'Dietmar', 'Dominik', 'Dora', 'Doris', 'Dorothea', 'Dragan', 'Edith', 'Edmund',
  'Eduard', 'Elena', 'Eleonora', 'Elfi', 'Elfriede', 'Elias', 'Elif', 'Elisa', 'Elisabeth', 'Elise', 'Elke',
  'Ella', 'Ellen', 'Elli', 'Elsa', 'Elvira', 'Emely', 'Emil', 'Emilia', 'Emilie', 'Emily', 'Emma', 'Engelbert',
  'Erich', 'Erik', 'Erika', 'Erna', 'Ernst', 'Erwin', 'Erwine', 'Esther', 'Eugen', 'Eva', 'Evelyn', 'Evi',
  'Fabian', 'Fabienne', 'Fanny', 'Fatma', 'Felicitas', 'Felix', 'Ferdinand', 'Fini', 'Finn', 'Florian',
  'Franz', 'Franzi', 'Franziska', 'Frida', 'Frieda', 'Friederike', 'Friedrich', 'Fritz', 'Gabi', 'Gabriel',
  'Gabriela', 'Gabriele', 'Georg', 'Gerald', 'Gerda', 'Gerhard', 'Gerlinde', 'Gernot', 'Gerti', 'Gertraud',
  'Gertrude', 'Gisela', 'Goran', 'Gottfried', 'Gregor', 'Greta', 'Grete', 'Gudrun', 'Gustav', 'Günter',
  'Günther', 'Hanna', 'Hannah', 'Hannelore', 'Hannes', 'Hanni', 'Hans', 'Hansi', 'Harald', 'Hedwig',
  'Heidelinde', 'Heidemarie', 'Heidi', 'Heike', 'Heinrich', 'Heinz', 'Helena', 'Helene', 'Helga', 'Helmut',
  'Helmuth', 'Henri', 'Henriette', 'Henry', 'Herbert', 'Hermann', 'Hermine', 'Herta', 'Hertha', 'Hilde',
  'Hildegard', 'Horst', 'Hubert', 'Hugo', 'Ida', 'Ignaz', 'Ilse', 'Ines', 'Inge', 'Ingeborg', 'Ingo', 'Ingrid',
  'Irene', 'Iris', 'Irmgard', 'Isabel', 'Isabella', 'Isabelle', 'Ivan', 'Ivana', 'Jacqueline', 'Jakob', 'Jan',
  'Jana', 'Janina', 'Jasmin', 'Jelena', 'Jennifer', 'Jens', 'Jessica', 'Joachim', 'Johann', 'Johanna',
  'Johannes', 'Jonas', 'Jonathan', 'Josef', 'Josefa', 'Josefine', 'Joseph', 'Josephine', 'Jovana', 'Judith',
  'Julia', 'Julian', 'Juliana', 'Juliane', 'Jutta', 'Jürgen', 'Karin', 'Karina', 'Karl', 'Karoline',
  'Katarina', 'Katharina', 'Kathi', 'Kathrin', 'Katja', 'Katrin', 'Kerstin', 'Klara', 'Klaudia', 'Klaus',
  'Konrad', 'Konstantin', 'Kristina', 'Kunigunde', 'Kurt', 'Lara', 'Lars', 'Laura', 'Laurenz', 'Lea', 'Leah',
  'Lena', 'Leni', 'Leo', 'Leon', 'Leonard', 'Leonhard', 'Leonie', 'Leopold', 'Liesl', 'Lili', 'Liliana',
  'Lilli', 'Lilly', 'Lilo', 'Lina', 'Linda', 'Lisa', 'Lisi', 'Lorenz', 'Lotta', 'Lotte', 'Louis', 'Louisa',
  'Luca', 'Lucas', 'Lucia', 'Ludwig', 'Luis', 'Luisa', 'Luise', 'Luka', 'Lukas', 'Luna', 'Lutz', 'Lydia',
  'Magdalena', 'Maja', 'Malia', 'Manfred', 'Manuel', 'Manuela', 'Mara', 'Marcel', 'Marco', 'Marcus',
  'Margareta', 'Margarete', 'Margit', 'Margot', 'Maria', 'Marianne', 'Marie', 'Marina', 'Mario', 'Marion',
  'Marko', 'Markus', 'Marla', 'Marlene', 'Marlies', 'Marlis', 'Martha', 'Martin', 'Martina', 'Mateo',
  'Mathias', 'Mathilde', 'Matthias', 'Max', 'Maximilian', 'Maximiliana', 'Mehmet', 'Melanie', 'Melina',
  'Melissa', 'Mia', 'Michael', 'Michaela', 'Michi', 'Milan', 'Milena', 'Milica', 'Mira', 'Miriam', 'Mitzi',
  'Mohammed', 'Moni', 'Monika', 'Moritz', 'Mustafa', 'Nadine', 'Nadja', 'Natalie', 'Natascha', 'Nico',
  'Nicole', 'Niklas', 'Nikola', 'Nikolaus', 'Nina', 'Noah', 'Noel', 'Nora', 'Norbert', 'Notburga', 'Olga',
  'Oliver', 'Olivia', 'Oskar', 'Ottilie', 'Otto', 'Patricia', 'Patrick', 'Patrizia', 'Paul', 'Paula',
  'Paulina', 'Pauline', 'Pepi', 'Petar', 'Peter', 'Petra', 'Philipp', 'Pia', 'Rafael', 'Raffael', 'Raimund',
  'Rainer', 'Ralf', 'Raphael', 'Rebecca', 'Regina', 'Reinhard', 'Reinhold', 'Renate', 'Resi', 'Richard',
  'Rita', 'Robert', 'Roland', 'Roman', 'Romana', 'Romy', 'Ronja', 'Rosa', 'Rosalia', 'Rosalinde', 'Rosemarie',
  'Rosi', 'Rosina', 'Rudolf', 'Rupert', 'Ruth', 'Sabine', 'Sabrina', 'Samira', 'Samuel', 'Sandra', 'Sara',
  'Sarah', 'Sebastian', 'Selina', 'Sepp', 'Siegfried', 'Sieglinde', 'Silke', 'Silvia', 'Simon', 'Simone',
  'Sissi', 'Sofia', 'Sonja', 'Sophia', 'Sophie', 'Stefan', 'Stefanie', 'Steffi', 'Stella', 'Stephan',
  'Stephanie', 'Stjepan', 'Susanne', 'Susi', 'Sven', 'Svenja', 'Tamara', 'Tanja', 'Teresa', 'Tereza', 'Theo',
  'Theodor', 'Theresa', 'Theresia', 'Thomas', 'Tim', 'Timo', 'Tina', 'Tobias', 'Tom', 'Toni', 'Traudi', 'Udo',
  'Ulrich', 'Ulrike', 'Ursula', 'Uschi', 'Uwe', 'Valentin', 'Valentina', 'Valerie', 'Vanessa', 'Vera',
  'Verena', 'Veronika', 'Viktor', 'Viktoria', 'Vincent', 'Viola', 'Vroni', 'Walter', 'Waltraud', 'Werner',
  'Wilhelm', 'Wilhelmine', 'Wolfgang', 'Wolfram', 'Yvonne', 'Zeynep', 'Zita', 'Zoe', 'Zoran', 'Zoé'
].map(x => x.toLocaleLowerCase('de')));

const sauber = w => String(w || '').replace(/[.,;:()"„“]/g, '').toLocaleLowerCase('de');

// Ein Wort gilt als Vorname, wenn es (oder bei Doppelnamen wie Hans-Peter der erste Teil) auf der Liste steht.
export function istVorname(wort) {
  const w = sauber(wort);
  return Boolean(w) && (VORNAMEN.has(w) || VORNAMEN.has(w.split('-')[0]));
}

// Liefert { vorname, nachname }. „Nachname, Vorname“ wird am Komma getrennt.
// Sonst: Steht das erste Wort auf der Liste, bleibt die Reihenfolge. Steht nur ein späteres Wort darauf,
// ist es (mit direkt folgenden Vornamen) der Vorname und die übrigen Wörter sind der Nachname. Ohne Treffer gilt das erste Wort.
export function namenTeilen(text) {
  const roh = String(text || '').trim().replace(/\s+/g, ' ');
  if (!roh) return { vorname: '', nachname: '' };
  const komma = roh.split(/\s*,\s*/);
  if (komma.length === 2 && komma[0] && komma[1]) return { vorname: komma[1], nachname: komma[0] };
  const w = roh.replace(/,/g, ' ').split(' ').filter(Boolean);
  if (w.length === 1) return { vorname: w[0], nachname: '' };
  if (!istVorname(w[0])) {
    const i = w.findIndex(istVorname);
    if (i > 0) {
      let j = i;
      while (j + 1 < w.length && istVorname(w[j + 1])) j++;
      return { vorname: w.slice(i, j + 1).join(' '), nachname: [...w.slice(0, i), ...w.slice(j + 1)].join(' ') };
    }
  }
  return { vorname: w[0], nachname: w.slice(1).join(' ') };
}
