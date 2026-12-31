import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App.jsx'

const plot = vi.hoisted(() => ({ props: null }))

vi.mock('react-plotly.js', () => ({
  default: (props) => {
    plot.props = props
    return <div data-testid="plot" />
  },
}))

describe('App reranking', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  function selectReranker() {
    fireEvent.click(screen.getByRole('button', { name: 'LLM reranker' }))
  }

  it('exposes which view is selected and updates it when switching', () => {
    render(<App />)

    const cosine = screen.getByRole('button', { name: 'Cosine similarity' })
    const reranker = screen.getByRole('button', { name: 'LLM reranker' })
    expect(cosine).toHaveAttribute('aria-pressed', 'true')
    expect(reranker).toHaveAttribute('aria-pressed', 'false')

    fireEvent.click(reranker)
    expect(cosine).toHaveAttribute('aria-pressed', 'false')
    expect(reranker).toHaveAttribute('aria-pressed', 'true')
  })

  it('posts the reranking request and displays returned reranked results', async () => {
    fetch.mockResolvedValue({
      ok: true,
      json: vi.fn().mockResolvedValue({
        query_position: [0, 0],
        total_documents: 1,
        results: [{
          id: 0,
          document: 'Machine learning models transform input data into predictions.',
          cosine_similarity: 0.9,
          cosine_rank: 1,
          rerank_score: 95,
          rerank_rank: 1,
          rank_change: 0,
          position: [1, 1],
        }],
      }),
    })
    render(<App />)

    selectReranker()
    fireEvent.click(screen.getByRole('button', { name: 'Retrieve and rerank' }))

    await waitFor(() => expect(fetch).toHaveBeenCalledOnce())
    expect(fetch).toHaveBeenCalledWith('/api/rerank/', expect.objectContaining({
      method: 'POST',
      body: expect.stringContaining('"top_k":3'),
    }))
    expect(screen.getByText('95.0')).toBeInTheDocument()
  })

  it('shows the safe reranking-service error returned by the API', async () => {
    fetch.mockResolvedValue({
      ok: false,
      json: vi.fn().mockResolvedValue({
        detail: 'Reranking is temporarily unavailable. Try again later or use cosine similarity.',
      }),
    })
    render(<App />)

    selectReranker()
    fireEvent.click(screen.getByRole('button', { name: 'Retrieve and rerank' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Reranking is temporarily unavailable. Try again later or use cosine similarity.',
    )
  })

  it.each([
    ['one chunk', { documents: { 0: ['Ensure this field has no more than 4000 characters.'] } }, 'Chunk 1: Ensure this field has no more than 4000 characters.'],
    ['the list of chunks', { documents: ['Ensure this field has no more than 100 elements.'] }, 'Document chunks: Ensure this field has no more than 100 elements.'],
    ['the query', { query: ['Ensure this field has no more than 4000 characters.'] }, 'Search query: Ensure this field has no more than 4000 characters.'],
    ['top_k', { top_k: ['top_k cannot exceed the number of document chunks.'] }, 'Relevant results: top_k cannot exceed the number of document chunks.'],
    ['several fields', { documents: { 2: ['Too long.'] }, query: ['Too long.'] }, 'Chunk 3: Too long. Search query: Too long.'],
    ['exactly three chunks', { documents: { 0: ['Too long.'], 1: ['Too long.'], 2: ['Too long.'] } }, 'Chunk 1: Too long. Chunk 2: Too long. Chunk 3: Too long.'],
    ['many chunks', { documents: { 0: ['Too long.'], 1: ['Too long.'], 4: ['Too long.'], 5: ['Too long.'], 9: ['Too long.'] } }, 'Chunk 1: Too long. Chunk 2: Too long. Chunk 5: Too long. (and 2 more)'],
    ['an unknown field', { other: ['Something else.'] }, 'The request could not be completed.'],
    ['nothing', null, 'The request could not be completed.'],
  ])('explains a rejected request with a problem in %s', async (_name, body, message) => {
    fetch.mockResolvedValue({ ok: false, json: async () => body })
    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: 'Visualize similarity' }))

    expect((await screen.findByRole('alert')).textContent).toBe(message)
  })

  it('shows the generic message when an error response is not JSON', async () => {
    fetch.mockResolvedValue({ ok: false, status: 500, json: async () => JSON.parse('<h1>Server Error</h1>') })
    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: 'Visualize similarity' }))

    expect((await screen.findByRole('alert')).textContent).toBe('The request could not be completed.')
  })

  it('shows the generic message when a successful response is not JSON', async () => {
    fetch.mockResolvedValue({ ok: true, json: async () => JSON.parse('<h1>Hello</h1>') })
    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: 'Visualize similarity' }))

    expect((await screen.findByRole('alert')).textContent).toBe('The request could not be completed.')
  })

  it.each(['Visualize similarity', 'Retrieve and rerank'])('says when the backend is not running after clicking %s', async (name) => {
    fetch.mockResolvedValue({ ok: false, status: 502, json: async () => JSON.parse('') })
    render(<App />)

    if (name === 'Retrieve and rerank') selectReranker()
    fireEvent.click(screen.getByRole('button', { name }))

    expect((await screen.findByRole('alert')).textContent).toBe('The backend isn\'t running. See "Run locally" in the README.')
  })

  it('shows the detail when a 502 has a JSON body', async () => {
    fetch.mockResolvedValue({ ok: false, status: 502, json: async () => ({ detail: 'Some detail.' }) })
    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: 'Visualize similarity' }))

    expect((await screen.findByRole('alert')).textContent).toBe('Some detail.')
  })

  it.each([
    ['no results or query position', {}],
    ['no query position', { results: [], total_documents: 0 }],
    ['no results', { query_position: [0, 0], total_documents: 0 }],
    ['a list instead of an object', []],
  ])('shows the generic message when a successful response has %s', async (_name, body) => {
    fetch.mockResolvedValue({ ok: true, json: async () => body })
    render(<App />)

    fireEvent.change(screen.getByLabelText('Search query'), { target: { value: 'My own query' } })
    fireEvent.click(screen.getByRole('button', { name: 'Visualize similarity' }))

    expect((await screen.findByRole('alert')).textContent).toBe('The request could not be completed.')
    expect(screen.getByLabelText('Search query')).toHaveValue('My own query')
  })

  it('requires a query and a non-empty document before making a request', () => {
    render(<App />)

    fireEvent.change(screen.getByLabelText(/Document chunks/), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Visualize similarity' }))

    expect(screen.getByRole('alert')).toHaveTextContent('Enter a query and at least one non-empty document line.')
    expect(fetch).not.toHaveBeenCalled()
  })

  const cosineResults = [
    { id: 0, document: 'First cosine candidate', cosine_similarity: 0.9, cosine_rank: 1, position: [1, 1] },
    { id: 1, document: 'Second cosine candidate', cosine_similarity: 0.8, cosine_rank: 2, position: [2, 2] },
  ]
  const rerankResults = [
    { ...cosineResults[1], rerank_score: 95, rerank_rank: 1, rank_change: 1 },
    { ...cosineResults[0], rerank_score: 50, rerank_rank: 2, rank_change: -1 },
  ]

  function resultsResponse(results) {
    return {
      ok: true,
      json: async () => ({ query_position: [0, 0], total_documents: 2, results }),
    }
  }

  function expectResultOrder(first, second) {
    const articles = screen.getAllByRole('article')
    expect(articles).toHaveLength(2)
    expect(within(articles[0]).getByText(first)).toBeInTheDocument()
    expect(within(articles[0]).getByText('#1')).toBeInTheDocument()
    expect(within(articles[1]).getByText(second)).toBeInTheDocument()
    expect(within(articles[1]).getByText('#2')).toBeInTheDocument()
  }

  it('posts the similarity request to the retrieval endpoint', async () => {
    fetch.mockResolvedValue(resultsResponse(cosineResults))
    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: 'Visualize similarity' }))

    await screen.findByText('First cosine candidate')
    expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/retrieve/', expect.objectContaining({ method: 'POST' }))
  })

  it('labels the chart by chunk and names the score on each tab', async () => {
    fetch.mockResolvedValueOnce(resultsResponse(cosineResults)).mockResolvedValueOnce(resultsResponse(rerankResults))
    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: 'Visualize similarity' }))
    await screen.findByText('First cosine candidate')
    let points = plot.props.data[1]
    expect(points.text).toEqual(['Chunk 1', 'Chunk 2'])
    expect(points.hovertemplate).toContain('%{customdata[0]}')
    expect(points.marker.line).toEqual({ color: '#e7eef8', width: 1.5 })
    expect(plot.props.data.map((trace) => trace.cliponaxis)).toEqual([false, false])
    expect(plot.props.layout.font.color).toBe('#e7eef8')
    expect(plot.props.layout.hoverlabel).toMatchObject({ bgcolor: '#07111f', font: { color: '#e7eef8' } })
    expect(points.marker.colorbar.title).toEqual({ text: 'Cosine score' })
    expect(points.hovertemplate).toContain('Cosine:')
    expect(points.hovertemplate).not.toContain('Rerank')

    selectReranker()
    fireEvent.click(screen.getByRole('button', { name: 'Retrieve and rerank' }))
    await screen.findByText('95.0')
    points = plot.props.data[1]
    expect(points.text).toEqual(['Chunk 2', 'Chunk 1'])
    expect(points.marker.colorbar.title).toEqual({ text: 'Rerank score' })
    expect(points.hovertemplate).toContain('Rerank:')
  })

  it.each([
    ['a short chunk', 'Bananas are yellow.', 'Bananas are yellow.'],
    ['words', 'Reranking uses a language model to assess relevance', 'Reranking uses a language model to<br>assess relevance'],
    ['a long link', `See https://example.com/${'a'.repeat(30)}`, `See<br>https://example.com/${'a'.repeat(16)}<br>${'a'.repeat(14)}`],
    ['a very long chunk', 'b'.repeat(36 * 7), `${'b'.repeat(36)}<br>`.repeat(6) + '…'],
    ['exactly six lines', 'b'.repeat(36 * 6), Array(6).fill('b'.repeat(36)).join('<br>')],
    ['tags', 'Use <b> & <br>', 'Use &lt;b&gt; &amp; &lt;br&gt;'],
    ['emoji', '😀'.repeat(37), `${'😀'.repeat(36)}<br>😀`],
  ])('fits %s in the chart tooltip', async (_name, document, tooltip) => {
    fetch.mockResolvedValue(resultsResponse([{ ...cosineResults[0], document }]))
    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: 'Visualize similarity' }))
    await screen.findByRole('article')

    expect(plot.props.data[1].customdata[0][0]).toBe(tooltip)
  })

  it('keeps cosine results out of the unsubmitted reranker view and restores them when switching back', async () => {
    fetch.mockResolvedValueOnce(resultsResponse(cosineResults))
    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: 'Visualize similarity' }))
    await screen.findByText('First cosine candidate')
    expectResultOrder('First cosine candidate', 'Second cosine candidate')

    selectReranker()
    expect(screen.getByRole('heading', { name: 'Reranked results' })).toBeInTheDocument()
    expect(screen.getByText(/Submit a query/)).toBeInTheDocument()
    expect(screen.queryByRole('article')).not.toBeInTheDocument()
    expect(screen.queryByTestId('plot')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Cosine similarity' }))
    expectResultOrder('First cosine candidate', 'Second cosine candidate')
  })

  it('retains distinct results, ranks and scores for each mode after running both requests', async () => {
    fetch.mockResolvedValueOnce(resultsResponse(rerankResults))
      .mockResolvedValueOnce(resultsResponse(cosineResults))
    render(<App />)

    selectReranker()
    fireEvent.click(screen.getByRole('button', { name: 'Retrieve and rerank' }))
    await screen.findByText('95.0')
    expectResultOrder('Second cosine candidate', 'First cosine candidate')

    fireEvent.click(screen.getByRole('button', { name: 'Cosine similarity' }))
    expect(screen.getByText(/Submit a query/)).toBeInTheDocument()
    expect(screen.queryByRole('article')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Visualize similarity' }))
    await screen.findByText('First cosine candidate')
    expectResultOrder('First cosine candidate', 'Second cosine candidate')
    expect(screen.queryByText('95.0')).not.toBeInTheDocument()

    selectReranker()
    expectResultOrder('Second cosine candidate', 'First cosine candidate')
    expect(screen.getByText('95.0')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Cosine similarity' }))
    expectResultOrder('First cosine candidate', 'Second cosine candidate')
    expect(screen.queryByText('95.0')).not.toBeInTheDocument()
  })

  it('stores an in-flight response under the submitted view even after switching tabs', async () => {
    let resolve
    fetch.mockImplementationOnce(() => new Promise((done) => { resolve = done }))
    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: 'Visualize similarity' }))
    selectReranker()
    await act(async () => { resolve(resultsResponse(cosineResults)) })

    expect(screen.getByRole('heading', { name: 'Reranked results' })).toBeInTheDocument()
    expect(screen.getByText(/Submit a query/)).toBeInTheDocument()
    expect(screen.queryByRole('article')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Cosine similarity' }))
    expectResultOrder('First cosine candidate', 'Second cosine candidate')
  })

  it('does not show a pending reranker failure under the cosine results', async () => {
    let resolve
    fetch.mockResolvedValueOnce(resultsResponse(cosineResults))
      .mockImplementationOnce(() => new Promise((done) => { resolve = done }))
    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: 'Visualize similarity' }))
    await screen.findByText('First cosine candidate')
    selectReranker()
    fireEvent.click(screen.getByRole('button', { name: 'Retrieve and rerank' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cosine similarity' }))
    await act(async () => {
      resolve({ ok: false, json: async () => ({ detail: 'Reranking is temporarily unavailable.' }) })
    })

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expectResultOrder('First cosine candidate', 'Second cosine candidate')

    selectReranker()
    expect(screen.getByRole('alert')).toHaveTextContent('Reranking is temporarily unavailable.')
    expect(screen.queryByRole('article')).not.toBeInTheDocument()
  })

  it('labels each view with the query that actually produced its cached results', async () => {
    fetch.mockResolvedValueOnce(resultsResponse(cosineResults))
      .mockResolvedValueOnce(resultsResponse(rerankResults))
    render(<App />)

    fireEvent.change(screen.getByLabelText('Search query'), { target: { value: '  machine learning predictions  ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Visualize similarity' }))
    expect(await screen.findByText('Results for "machine learning predictions"')).toBeInTheDocument()
    expect(JSON.parse(fetch.mock.calls[0][1].body).query).toBe('machine learning predictions')

    selectReranker()
    expect(screen.queryByText(/^Results for/)).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Search query'), { target: { value: 'cosine angle vectors' } })
    fireEvent.click(screen.getByRole('button', { name: 'Retrieve and rerank' }))
    expect(await screen.findByText('Results for "cosine angle vectors"')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Cosine similarity' }))
    expect(screen.getByLabelText('Search query')).toHaveValue('cosine angle vectors')
    expect(screen.getByText('Results for "machine learning predictions"')).toBeInTheDocument()
    expectResultOrder('First cosine candidate', 'Second cosine candidate')
  })

  it('keeps the submitted query label when the input changes during a request', async () => {
    let resolve
    fetch.mockImplementationOnce(() => new Promise((done) => { resolve = done }))
    render(<App />)

    fireEvent.change(screen.getByLabelText('Search query'), { target: { value: 'Initial query' } })
    fireEvent.click(screen.getByRole('button', { name: 'Visualize similarity' }))
    fireEvent.change(screen.getByLabelText('Search query'), { target: { value: 'Edited query' } })
    await act(async () => { resolve(resultsResponse(cosineResults)) })

    expect(screen.getByText('Results for "Initial query"')).toBeInTheDocument()
    expect(screen.queryByText('Results for "Edited query"')).not.toBeInTheDocument()
  })

  it('clears an old error when a retry in the same mode succeeds', async () => {
    fetch.mockResolvedValueOnce({ ok: false, json: async () => ({ detail: 'Try again later.' }) })
      .mockResolvedValueOnce(resultsResponse(cosineResults))
    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: 'Visualize similarity' }))
    await screen.findByRole('alert')
    fireEvent.click(screen.getByRole('button', { name: 'Visualize similarity' }))
    await screen.findByText('First cosine candidate')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('removes old results and their query label when a new request in the same mode fails', async () => {
    fetch.mockResolvedValueOnce(resultsResponse(cosineResults))
      .mockResolvedValueOnce({ ok: false, json: async () => ({ detail: 'Try again later.' }) })
    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: 'Visualize similarity' }))
    await screen.findByText('First cosine candidate')
    expect(screen.getByText(/^Results for/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Visualize similarity' }))
    await screen.findByRole('alert')
    expect(screen.queryByRole('article')).not.toBeInTheDocument()
    expect(screen.queryByText(/^Results for/)).not.toBeInTheDocument()
  })

  it('blocks a second request from the other tab while one is pending', async () => {
    let resolve
    fetch.mockImplementationOnce(() => new Promise((done) => { resolve = done }))
    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: 'Visualize similarity' }))
    selectReranker()
    const pendingButton = screen.getByRole('button', { name: 'Analyzing...' })
    expect(pendingButton).toBeDisabled()
    fireEvent.click(pendingButton)
    expect(fetch).toHaveBeenCalledOnce()
    await act(async () => { resolve(resultsResponse(cosineResults)) })
    expect(screen.getByRole('button', { name: 'Retrieve and rerank' })).toBeEnabled()
  })
})
