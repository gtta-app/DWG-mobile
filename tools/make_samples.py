import ezdxf, math, random, sys
out = sys.argv[1]
random.seed(1)
def build(ver, fname):
    doc = ezdxf.new(ver, setup=True)
    if ver == 'R2000':
        doc.header['$DWGCODEPAGE'] = 'ANSI_1250'
    msp = doc.modelspace()
    doc.layers.add('UTAK', color=8)
    doc.layers.add('ÉPÜLETEK', color=3)
    doc.layers.add('FELIRAT', color=2)
    doc.layers.add('NYOMVONAL', color=1)
    blk = doc.blocks.new('IGENYHELY')
    blk.add_circle((0, 0), 1.5)
    blk.add_line((-1.5, 0), (1.5, 0)); blk.add_line((0, -1.5), (0, 1.5))
    blk.add_attdef('CIM', (2, 0.5), dxfattribs={'height': 1.0})
    blk.add_attdef('HRSZ', (2, -1.2), dxfattribs={'height': 0.8})
    for i in range(12):
        for j in range(6):
            x, y = i * 25, j * 30
            msp.add_lwpolyline([(x, y), (x + 15, y), (x + 15, y + 12), (x, y + 12)], close=True, dxfattribs={'layer': 'ÉPÜLETEK'})
            ref = msp.add_blockref('IGENYHELY', (x + 7.5, y + 6), dxfattribs={'layer': 'NYOMVONAL'})
            ref.add_auto_attribs({'CIM': f'Fő utca {i*6+j+1}.', 'HRSZ': f'{100+i*6+j}/2'})
    for j in range(7):
        msp.add_line((-10, j * 30 - 9), (300, j * 30 - 9), dxfattribs={'layer': 'UTAK'})
    msp.add_text('Árvíztűrő tükörfúrógép – ŐŰ', dxfattribs={'layer': 'FELIRAT', 'height': 4, 'rotation': 10}).set_placement((10, 200))
    msp.add_mtext('Többsoros\\Pfelirat {\\C1;piros}', dxfattribs={'layer': 'FELIRAT', 'char_height': 3}).set_location((150, 200))
    msp.add_circle((320, 50), 10, dxfattribs={'color': 5})
    msp.add_arc((320, 100), 12, 30, 240, dxfattribs={'color': 6})
    msp.add_ellipse((320, 150), major_axis=(15, 5), ratio=0.4)
    msp.add_spline([(340, 0), (360, 30), (380, -10), (400, 40)])
    msp.add_lwpolyline([(340, 60, 0, 0, 0.5), (380, 60, 0, 0, 0), (380, 90)], format='xyseb', dxfattribs={'color': 4})
    h = msp.add_hatch(color=1); h.paths.add_polyline_path([(340, 100), (380, 100), (380, 130), (340, 130)], is_closed=True)
    d = msp.add_linear_dim(base=(0, -20), p1=(0, -9), p2=(100, -9), dxfattribs={'layer': 'FELIRAT'}); d.render()
    msp.add_point((300, 200))
    doc.saveas(f'{out}/{fname}')
build('R2018', 'minta_r2018.dxf')
build('R2000', 'minta_r2000_1250.dxf')
