const handler = require('../../../lib/functions/station-process').handler
const event = require('../../events/station-event.json')
const s3 = require('../../../lib/helpers/s3')
const util = require('../../../lib/helpers/util')
const station = require('../../../lib/models/station')
const { Client } = require('pg')

describe('station processing', () => {
  let mockResponse

  beforeEach(() => {
    // setup mocks
    mockResponse = {
      Body: {
        transformToString: jest.fn()
      }
    }

    jest.spyOn(s3, 'getObject').mockResolvedValue(mockResponse)
    jest.spyOn(util, 'parseCsv')
    jest.spyOn(s3, 'putObject').mockResolvedValue({})
    jest.spyOn(station, 'saveToDb').mockResolvedValue({})
    jest.spyOn(station, 'saveToObjects').mockResolvedValue({})
    jest.spyOn(station, 'refreshStationMview').mockResolvedValue({})
    jest.spyOn(Client.prototype, 'connect').mockResolvedValue({})
    jest.spyOn(Client.prototype, 'query').mockResolvedValue({})
    jest.spyOn(Client.prototype, 'end').mockResolvedValue({})
    jest.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('station process', async () => {
    mockResponse.Body.transformToString.mockResolvedValue('Telemetry_ID,Region\n123,Test')
    await handler(event)
    expect(station.saveToDb).toHaveBeenCalledWith([{ Telemetry_ID: '123', Region: 'Test' }], expect.anything())
    expect(station.saveToObjects).toHaveBeenCalledWith([{ Telemetry_ID: '123', Region: 'Test' }], event.Records[0].s3.bucket.name, s3)
  })

  it.each([
    ['empty', ''],
    ['whitespace-only', ' \t\r\n'],
    ['header-only', 'Telemetry_ID,Region\n'],
    ['blank-field rows only', 'Telemetry_ID,Region\n,\n , \n']
  ])('rejects a %s station file before database or S3 writes', async (description, body) => {
    mockResponse.Body.transformToString.mockResolvedValue(body)

    await expect(handler(event)).rejects.toThrow(
      'Station import rejected: no station records found in s3://devldnlfws3bkt001/fwfidata/ENT_7010/rloiStationData.csv'
    )
    expect(station.saveToDb).not.toHaveBeenCalled()
    expect(station.refreshStationMview).not.toHaveBeenCalled()
    expect(station.saveToObjects).not.toHaveBeenCalled()
    expect(Client.prototype.query).not.toHaveBeenCalled()
    expect(s3.putObject).not.toHaveBeenCalled()
  })

  it('skips blank rows but retains partially populated rows', async () => {
    mockResponse.Body.transformToString.mockResolvedValue('Telemetry_ID,Region\n,\n123,Test\n , \n,Test')

    await handler(event)

    const expectedStations = [
      { Telemetry_ID: '123', Region: 'Test' },
      { Telemetry_ID: '', Region: 'Test' }
    ]
    expect(station.saveToDb).toHaveBeenCalledWith(expectedStations, expect.anything())
    expect(station.saveToObjects).toHaveBeenCalledWith(expectedStations, event.Records[0].s3.bucket.name, s3)
    expect(console.warn).toHaveBeenCalledWith(
      'Station import: skipped 2 blank rows in s3://devldnlfws3bkt001/fwfidata/ENT_7010/rloiStationData.csv'
    )
  })

  it('station process S3 error', async () => {
    s3.getObject = () => {
      return Promise.reject(new Error('test error'))
    }
    await expect(handler(event)).rejects.toThrow()
  })
})
