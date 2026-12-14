// Public holidays for W.P. Kuala Lumpur (federal + KL state holidays, plus replacement days when a holiday falls on a Sunday).
// Source: Hari Kelepasan Am 2027, Bahagian Kabinet, Perlembagaan dan Perhubungan Antara Kerajaan, JPM (kabinet.gov.my/hari-kelepasan-am).
// * = date may change (moon sighting / announcement). Add new years here each year when the government publishes the list.
const KL_HOLIDAYS = {
  '2026-12': [[25, 'Christmas']],
  '2027-01': [[1, 'New Year'], [22, 'Thaipusam']],
  '2027-02': [[1, 'Federal Territory Day'], [6, 'Chinese New Year'], [7, 'Chinese New Year (day 2)'], [8, 'Replacement holiday (CNY day 2 on Sunday)'], [24, 'Nuzul Al-Quran']],
  '2027-03': [[10, 'Hari Raya Aidilfitri*'], [11, 'Hari Raya Aidilfitri day 2*']],
  '2027-05': [[1, "Workers' Day"], [17, 'Hari Raya Haji*'], [20, 'Wesak Day']],
  '2027-06': [[6, 'Awal Muharram'], [7, "Agong's Birthday"], [8, 'Replacement holiday (Awal Muharram on Sunday)']],
  '2027-08': [[15, "Prophet Muhammad's Birthday"], [16, 'Replacement holiday (Maulidur Rasul on Sunday)'], [31, 'National Day']],
  '2027-09': [[16, 'Malaysia Day']],
  '2027-10': [[28, 'Deepavali*']],
  '2027-12': [[25, 'Christmas']]
};

function klHolidays(month) { return (KL_HOLIDAYS[month] || []).map(([d, name]) => ({ d, name })); }
function klHolidayText(list) { return list.map(h => `${h.d} (${h.name})`).join(', '); }
