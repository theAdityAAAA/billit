// Days when a food shop in Maharashtra may sell far more or less than usual. They are only pointed out next to the forecast.
// Festivals follow the moon, so their dates are listed for each year. Add the next year's from the state's holiday list.
const EVERY_YEAR = { '01-01': 'New Year', '01-26': 'Republic Day', '02-14': "Valentine's Day", '05-01': 'Maharashtra Day', '08-15': 'Independence Day', '10-02': 'Gandhi Jayanti', '12-24': 'Christmas Eve', '12-25': 'Christmas', '12-31': "New Year's Eve" };
const FESTIVALS = {
  '2027-02-19': 'Shivaji Jayanti', '2027-03-10': 'Around Eid', '2027-03-11': 'Around Eid', '2027-03-22': 'Around Holi', '2027-03-23': 'Around Holi', '2027-03-26': 'Good Friday', '2027-04-07': 'Gudi Padwa', '2027-05-17': 'Bakrid', '2027-08-17': 'Raksha Bandhan', '2027-09-04': 'Ganesh Chaturthi',
  '2027-10-09': 'Dussehra', '2027-10-29': 'Diwali', '2027-10-30': 'Diwali', '2027-10-31': 'Bhaubeej',
};
export const specialDay = day => FESTIVALS[day] || EVERY_YEAR[day.slice(5)] || '';
